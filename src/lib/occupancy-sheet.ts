import * as XLSX from "xlsx";
import { dateKeyInTz, timeKeyInTz } from "@/lib/exhibition-time";

/**
 * Чтение Google-таблицы для /admin/occupancy и лимитов.
 * Вкладки с «групп» в названии идут в «группы», остальные (например «безнал») — в «безнал».
 * Ожидаемые колонки в каждом листе: [Дата сеанса, Время сеанса, Кол-во билетов/человек].
 * Несколько строк с одной датой и временем суммируются.
 * Отрицательное количество — возврат: вычитается из суммы за этот час (итог за час не ниже 0).
 */

const DEFAULT_OCCUPANCY_SHEET_XLSX_URL =
  "https://docs.google.com/spreadsheets/d/1jycKkAU4V4tvlDWt-WiXQV-9rY1DMb7Y1axMnFPy-H4/export?format=xlsx";
const DEFAULT_CASH_DESK_SHEET_XLSX_URL =
  "https://docs.google.com/spreadsheets/d/1HfvLFxM8T-tqV8yS0vAZ2BgoXxL5ncIMi8fWj9x_t1Q/export?format=xlsx";

const FETCH_TIMEOUT_MS = 10_000;
/** TTL кэша книги для публичных лимитов (витрина, чекаут, регистрация QR). */
const CACHE_TTL_MS = 60_000;

export type OccupancySheetResult =
  | { status: "ok"; cashByTimeKey: Map<string, number>; groupsByTimeKey: Map<string, number> }
  | { status: "unavailable" };

export type CashDeskSheetResult =
  | { status: "ok"; byTimeKey: Map<string, number> }
  | { status: "unavailable" };

type SheetBucket = {
  /** YYYY-MM-DD → (HH:MM → сумма) */
  byFullDate: Map<string, Map<string, number>>;
  /** MM-DD (когда год не указан) → (HH:MM → сумма) */
  byMonthDay: Map<string, Map<string, number>>;
};

type ParsedBook = {
  /** Вкладки «безнал» (всё, что не «группы»). */
  cash: SheetBucket;
  /** Вкладки с «групп» в названии. */
  groups: SheetBucket;
};

let cachedBook: { book: ParsedBook; fetchedAt: number } | null = null;
let inflightFetch: Promise<ParsedBook | null> | null = null;

let cachedCashDesk: { bucket: SheetBucket; fetchedAt: number } | null = null;
let inflightCashDeskFetch: Promise<SheetBucket | null> | null = null;

function getSheetUrl(): string | null {
  const raw = process.env.OCCUPANCY_SHEET_CSV_URL?.trim();
  if (raw === "off") return null;
  return raw || DEFAULT_OCCUPANCY_SHEET_XLSX_URL;
}

function getCashDeskSheetUrl(): string | null {
  const raw = process.env.CASH_DESK_SHEET_CSV_URL?.trim();
  if (raw === "off") return null;
  return raw || DEFAULT_CASH_DESK_SHEET_XLSX_URL;
}

function emptyBucket(): SheetBucket {
  return { byFullDate: new Map(), byMonthDay: new Map() };
}

function emptyBook(): ParsedBook {
  return { cash: emptyBucket(), groups: emptyBucket() };
}

function isGroupsSheet(sheetName: string): boolean {
  return sheetName.toLowerCase().includes("групп");
}

function addCount(outer: Map<string, Map<string, number>>, datePart: string, timeKey: string, count: number) {
  let inner = outer.get(datePart);
  if (!inner) {
    inner = new Map();
    outer.set(datePart, inner);
  }
  inner.set(timeKey, (inner.get(timeKey) ?? 0) + count);
}

/** Разбирает дату из ячейки в { full: "YYYY-MM-DD" } или { monthDay: "MM-DD" }. */
function parseDateCell(raw: unknown): { full?: string; monthDay?: string } | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 20_000 && raw < 100_000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (!parsed) return null;
    const yyyy = String(parsed.y).padStart(4, "0");
    const mm = String(parsed.m).padStart(2, "0");
    const dd = String(parsed.d).padStart(2, "0");
    return { full: `${yyyy}-${mm}-${dd}` };
  }

  const s = String(raw ?? "").trim();
  if (!s) return null;

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (iso) {
    return { full: `${iso[1]}-${iso[2]!.padStart(2, "0")}-${iso[3]!.padStart(2, "0")}` };
  }

  // Поддержка DD.MM, DD.MM.YY, DD.MM.YYYY, а также случайных двойных точек вроде 11.12..2026.
  const dmy = /^(\d{1,2})\.+(\d{1,2})(?:\.+(\d{2,4}))?$/.exec(s);
  if (!dmy) return null;
  const dd = dmy[1]!.padStart(2, "0");
  const mm = dmy[2]!.padStart(2, "0");
  const yr = dmy[3];
  if (yr) {
    const fullYear = yr.length === 2 ? `20${yr}` : yr;
    return { full: `${fullYear}-${mm}-${dd}` };
  }
  return { monthDay: `${mm}-${dd}` };
}

/** Нормализует время к HH:MM (поддерживает H:MM, HH:MM, HH:MM:SS и Excel-дробь суток). */
function normalizeTimeKey(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0 && raw < 1) {
    const totalMinutes = Math.round(raw * 24 * 60);
    const hh = Math.floor(totalMinutes / 60) % 24;
    const mm = totalMinutes % 60;
    return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  }

  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(raw ?? "").trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** Количество билетов из ячейки. Отрицательное значение — возврат (вычитается). Ноль и мусор — null. */
function parseTicketCount(raw: unknown): number | null {
  if (typeof raw === "number") {
    const n = Math.round(raw);
    return Number.isFinite(raw) && n !== 0 ? n : null;
  }
  const cleaned = String(raw ?? "").replace(/[\s\u00a0]/g, "");
  if (!/^-?\d+$/.test(cleaned)) return null;
  const n = Number.parseInt(cleaned, 10);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

async function fetchAndParseBook(url: string): Promise<ParsedBook | null> {
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error("[occupancy] google sheet http", res.status);
      return null;
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("text/html")) {
      console.error("[occupancy] google sheet returned html (access denied)");
      return null;
    }

    const buf = Buffer.from(await res.arrayBuffer());
    const wb = XLSX.read(buf, { type: "buffer" });

    const book = emptyBook();
    for (const sheetName of wb.SheetNames) {
      const sheet = wb.Sheets[sheetName];
      if (!sheet) continue;
      const bucket = isGroupsSheet(sheetName) ? book.groups : book.cash;
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true });
      for (const cols of rows) {
        if (!Array.isArray(cols) || cols.length < 3) continue;
        const parsedDate = parseDateCell(cols[0]);
        if (!parsedDate) continue;
        const timeKey = normalizeTimeKey(cols[1]);
        if (!timeKey) continue;
        const count = parseTicketCount(cols[2]);
        if (count == null) continue;
        if (parsedDate.full) {
          addCount(bucket.byFullDate, parsedDate.full, timeKey, count);
        } else if (parsedDate.monthDay) {
          addCount(bucket.byMonthDay, parsedDate.monthDay, timeKey, count);
        }
      }
    }

    cachedBook = { book, fetchedAt: Date.now() };
    return book;
  } catch (err) {
    console.error("[occupancy] google sheet error", err instanceof Error ? err.message : "UNKNOWN");
    return null;
  }
}

async function getBook(opts?: { fresh?: boolean }): Promise<ParsedBook | null> {
  const url = getSheetUrl();
  if (!url) return emptyBook();

  const fresh = opts?.fresh ?? false;
  if (!fresh && cachedBook && Date.now() - cachedBook.fetchedAt < CACHE_TTL_MS) {
    return cachedBook.book;
  }

  if (!fresh && inflightFetch) {
    const res = await inflightFetch;
    return res ?? cachedBook?.book ?? null;
  }

  const p = fetchAndParseBook(url);
  if (!fresh) {
    inflightFetch = p;
    try {
      const res = await p;
      return res ?? cachedBook?.book ?? null;
    } finally {
      if (inflightFetch === p) inflightFetch = null;
    }
  }
  return p;
}

function getByTimeKeyForDate(bucket: SheetBucket, targetDate: string): Map<string, number> {
  const out = new Map<string, number>();
  const fullMap = bucket.byFullDate.get(targetDate);
  if (fullMap) {
    for (const [tk, n] of fullMap) out.set(tk, (out.get(tk) ?? 0) + n);
  }
  const mdMap = bucket.byMonthDay.get(targetDate.slice(5));
  if (mdMap) {
    for (const [tk, n] of mdMap) out.set(tk, (out.get(tk) ?? 0) + n);
  }
  // Возвраты уже вычтены при суммировании; за час не может быть меньше нуля.
  for (const [tk, n] of out) out.set(tk, Math.max(0, n));
  return out;
}

function getBucketCount(bucket: SheetBucket, dateKey: string, timeKey: string): number {
  const a = bucket.byFullDate.get(dateKey)?.get(timeKey) ?? 0;
  const b = bucket.byMonthDay.get(dateKey.slice(5))?.get(timeKey) ?? 0;
  return Math.max(0, a + b);
}

/** Сумма по всем вкладкам (безнал + группы) для публичных лимитов. */
function getCountForDateAndTime(book: ParsedBook, dateKey: string, timeKey: string): number {
  return getBucketCount(book.cash, dateKey, timeKey) + getBucketCount(book.groups, dateKey, timeKey);
}

/**
 * Загружает Google-таблицу и суммирует количество билетов по времени (HH:MM)
 * для указанной даты YYYY-MM-DD, отдельно по «безналу» и «группам».
 * Для /admin/occupancy вызывается с fresh: true.
 */
export async function loadOccupancySheetForDate(
  targetDate: string,
  opts?: { fresh?: boolean },
): Promise<OccupancySheetResult> {
  const book = await getBook(opts);
  if (!book) return { status: "unavailable" };
  return {
    status: "ok",
    cashByTimeKey: getByTimeKeyForDate(book.cash, targetDate),
    groupsByTimeKey: getByTimeKeyForDate(book.groups, targetDate),
  };
}

async function fetchAndParseCashDesk(url: string): Promise<SheetBucket | null> {
  try {
    const res = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error("[occupancy] cash desk sheet http", res.status);
      return null;
    }

    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("text/html")) {
      console.error("[occupancy] cash desk sheet returned html (access denied)");
      return null;
    }

    const buf = Buffer.from(await res.arrayBuffer());
    const wb = XLSX.read(buf, { type: "buffer" });

    const bucket = emptyBucket();
    for (const sheetName of wb.SheetNames) {
      const sheet = wb.Sheets[sheetName];
      if (!sheet) continue;
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true });
      for (const cols of rows) {
        if (!Array.isArray(cols) || cols.length < 3) continue;
        const parsedDate = parseDateCell(cols[0]);
        if (!parsedDate) continue;
        const timeKey = normalizeTimeKey(cols[1]);
        if (!timeKey) continue;
        const count = parseTicketCount(cols[2]);
        if (count == null) continue;
        if (parsedDate.full) {
          addCount(bucket.byFullDate, parsedDate.full, timeKey, count);
        } else if (parsedDate.monthDay) {
          addCount(bucket.byMonthDay, parsedDate.monthDay, timeKey, count);
        }
      }
    }

    cachedCashDesk = { bucket, fetchedAt: Date.now() };
    return bucket;
  } catch (err) {
    console.error("[occupancy] cash desk sheet error", err instanceof Error ? err.message : "UNKNOWN");
    return null;
  }
}

async function getCashDeskBucket(opts?: { fresh?: boolean }): Promise<SheetBucket | null> {
  const url = getCashDeskSheetUrl();
  if (!url) return emptyBucket();

  const fresh = opts?.fresh ?? false;
  if (!fresh && cachedCashDesk && Date.now() - cachedCashDesk.fetchedAt < CACHE_TTL_MS) {
    return cachedCashDesk.bucket;
  }

  if (!fresh && inflightCashDeskFetch) {
    const res = await inflightCashDeskFetch;
    return res ?? cachedCashDesk?.bucket ?? null;
  }

  const p = fetchAndParseCashDesk(url);
  if (!fresh) {
    inflightCashDeskFetch = p;
    try {
      const res = await p;
      return res ?? cachedCashDesk?.bucket ?? null;
    } finally {
      if (inflightCashDeskFetch === p) inflightCashDeskFetch = null;
    }
  }
  return p;
}

/**
 * Загружает Google-таблицу продаж кассы и суммирует количество билетов по времени (HH:MM)
 * для указанной даты YYYY-MM-DD.
 */
export async function loadCashDeskSheetForDate(
  targetDate: string,
  opts?: { fresh?: boolean },
): Promise<CashDeskSheetResult> {
  const bucket = await getCashDeskBucket(opts);
  if (!bucket) return { status: "unavailable" };
  return {
    status: "ok",
    byTimeKey: getByTimeKeyForDate(bucket, targetDate),
  };
}

/**
 * Возвращает Map<slotId, count> из Google-таблиц (безнал + группы + касса) для списка слотов Дома Рождества (с кэшем 60 с).
 * При недоступности таблицы использует последний кэш или 0, чтобы не ломать витрину.
 */
export async function getOccupancySheetCountsForSlots(
  slots: Array<{ id: string; startsAt: Date }>,
  tz: string,
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (slots.length === 0) return out;
  const [book, cashDesk] = await Promise.all([
    getBook({ fresh: false }),
    getCashDeskBucket({ fresh: false }),
  ]);
  if (!book && !cashDesk) return out;
  for (const s of slots) {
    const dk = dateKeyInTz(s.startsAt, tz);
    const tk = timeKeyInTz(s.startsAt, tz);
    const count =
      (book ? getCountForDateAndTime(book, dk, tk) : 0) +
      (cashDesk ? getBucketCount(cashDesk, dk, tk) : 0);
    if (count > 0) out.set(s.id, count);
  }
  return out;
}

/**
 * Возвращает количество билетов из Google-таблиц (безнал + группы + касса) для одного слота (с кэшем 60 с).
 * Вызывать до prisma.$transaction, чтобы не держать row lock во время сетевого запроса.
 */
export async function getOccupancySheetCountForSlot(startsAt: Date, tz: string): Promise<number> {
  const [book, cashDesk] = await Promise.all([
    getBook({ fresh: false }),
    getCashDeskBucket({ fresh: false }),
  ]);
  const dk = dateKeyInTz(startsAt, tz);
  const tk = timeKeyInTz(startsAt, tz);
  return (
    (book ? getCountForDateAndTime(book, dk, tk) : 0) +
    (cashDesk ? getBucketCount(cashDesk, dk, tk) : 0)
  );
}
