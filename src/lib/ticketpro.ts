import { z } from "zod";

/**
 * Клиент статистики Ticketpro (API v1, док «Получение статистики по мероприятиям»).
 * Только чтение. Учётные данные и client_session_id живут на сервере и наружу не уходят.
 *
 * Логин подтверждён пробой (GET с login_name / login_password).
 * В занятость входят sold_count + sold_cashless_count; not_payed_cashless_count — нет.
 */

const DEFAULT_BASE_URL = "https://auth.ticketpro.by/ticket-wp-api/v1";
const REQUEST_TIMEOUT_MS = 8_000;
/** Короткий кэш статистики: страница обновляется часто, Ticketpro не нужно дёргать на каждый запрос. */
const STATS_CACHE_MS = 30_000;
/** Срок жизни кэшированной сессии: обновляем проактивно, не дожидаясь протухания на стороне Ticketpro. */
const SESSION_TTL_MS = 15 * 60_000;

export type TicketproErrorCode =
  | "NOT_CONFIGURED"
  | "AUTH"
  | "HTTP"
  | "NETWORK"
  | "TIMEOUT"
  | "BAD_RESPONSE";

export class TicketproError extends Error {
  readonly code: TicketproErrorCode;
  constructor(code: TicketproErrorCode, message: string) {
    super(message);
    this.name = "TicketproError";
    this.code = code;
  }
}

export type TicketproConfig = {
  baseUrl: string;
  login: string;
  password: string;
};

export type TicketproSession = {
  clientId: number;
  sessionId: string;
};

export type TicketproEventStat = {
  /** Свободные места по данным Ticketpro. */
  freeCount: number;
  /** Реализовано без безнала. */
  soldCount: number;
  /** Реализовано и оплачено по безналу. Входит в занятость. */
  soldCashlessCount: number;
  /** Неоплаченные билеты по безналу. Не входят в занятость. */
  notPaidCashlessCount: number;
};

/** Оплаченные билеты Ticketpro для занятости: без безнала + оплаченный безнал. */
export function ticketproOccupiedCount(stat: TicketproEventStat): number {
  return stat.soldCount + stat.soldCashlessCount;
}

const loginResponseSchema = z
  .object({
    client_id: z.number().int(),
    client_session_id: z.string().min(1),
  })
  .passthrough();

const eventStatResponseSchema = z
  .object({
    free_count: z.number().int().nonnegative(),
    sold_count: z.number().int().nonnegative(),
    sold_cashless_count: z.number().int().nonnegative(),
    not_payed_cashless_count: z.number().int().nonnegative(),
  })
  .passthrough();

/** Конфиг из окружения. Null — интеграция не настроена, колонки показываются как «н/д». */
export function getTicketproConfig(): TicketproConfig | null {
  const login = process.env.TICKETPRO_LOGIN?.trim();
  const password = process.env.TICKETPRO_PASSWORD ?? "";
  if (!login || !password) return null;
  const baseUrl = (process.env.TICKETPRO_BASE_URL?.trim() || DEFAULT_BASE_URL).replace(/\/+$/, "");
  return { baseUrl, login, password };
}

/** Маскировка session id для логов и ошибок: только первые символы. */
export function maskSessionId(sessionId: string): string {
  return sessionId.length <= 4 ? "****" : `${sessionId.slice(0, 4)}…`;
}

/**
 * Заголовки как у браузерного запроса портала promoter.ticketpro.by.
 * Проба работает с ними; без них шлюз может отсекать запросы.
 */
const PORTAL_HEADERS: Record<string, string> = {
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9,ru;q=0.8",
  Origin: "https://promoter.ticketpro.by",
  Referer: "https://promoter.ticketpro.by/",
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-site",
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
};

async function request(url: string, init: RequestInit): Promise<{ status: number; json: unknown }> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { ...PORTAL_HEADERS, ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    const isTimeout = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    throw new TicketproError(isTimeout ? "TIMEOUT" : "NETWORK", isTimeout ? "Ticketpro не ответил вовремя" : "Ticketpro недоступен");
  }
  let json: unknown = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

/**
 * Логин: GET /login?login_name=&login_password= (подтверждено пробой, HTTP 200, client_id + client_session_id).
 */
async function loginRequest(cfg: TicketproConfig): Promise<{ status: number; json: unknown }> {
  const qs = new URLSearchParams({ login_name: cfg.login, login_password: cfg.password });
  return request(`${cfg.baseUrl}/login?${qs.toString()}`, { method: "GET" });
}

/** Логин. Бросает TicketproError, пароль и session id в сообщения не попадают. */
export async function loginTicketpro(cfg: TicketproConfig): Promise<TicketproSession> {
  const { status, json } = await loginRequest(cfg);
  if (status === 401 || status === 403) {
    throw new TicketproError("AUTH", "Ticketpro отклонил логин или пароль");
  }
  if (status < 200 || status >= 300) {
    throw new TicketproError("HTTP", `Ticketpro login: HTTP ${status}`);
  }
  const parsed = loginResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new TicketproError("BAD_RESPONSE", "Ticketpro login: неожиданный ответ");
  }
  return { clientId: parsed.data.client_id, sessionId: parsed.data.client_session_id };
}

type GlobalTicketpro = {
  session?: TicketproSession;
  sessionAt?: number;
  loginInFlight?: Promise<TicketproSession>;
  statCache?: Map<string, { at: number; value: TicketproEventStat }>;
  statInflight?: Map<string, Promise<TicketproEventStat>>;
  eventsCache?: { at: number; value: TicketproEvent[] };
};

/**
 * При истёкшей или сброшенной сессии Ticketpro отдаёт не только 401/403, но и HTTP 502 (text/html)
 * или невалидный JSON. Поэтому на AUTH / HTTP / BAD_RESPONSE перелогиниваемся один раз.
 */
function shouldReloginOnError(err: unknown): boolean {
  return (
    err instanceof TicketproError &&
    (err.code === "AUTH" || err.code === "HTTP" || err.code === "BAD_RESPONSE")
  );
}

const STAT_FETCH_CONCURRENCY = 8;

/** Мероприятие из списка. dateTimeFrom — как отдаёт Ticketpro, «YYYY-MM-DD HH:MM:SS» (минское время). */
export type TicketproEvent = {
  id: string;
  dateTimeFrom: string;
  /** Название на русском. Пусто, если не задано. */
  nameRu: string;
};

const EVENTS_PAGE_SIZE = 100;
const EVENTS_MAX = 10_000;
/** Список мероприятий большой (~2300 записей, 23 страницы), поэтому кэш длиннее, чем у статистики. */
const EVENTS_CACHE_MS = 10 * 60_000;

const eventsPageSchema = z
  .object({
    all_count: z.number().int().nonnegative().optional(),
    events: z.array(z.record(z.string(), z.unknown())).optional(),
  })
  .passthrough();

function parseEvent(raw: Record<string, unknown>): TicketproEvent | null {
  const id = raw.id;
  const dateTimeFrom = raw.date_time_from;
  if ((typeof id !== "number" && typeof id !== "string") || typeof dateTimeFrom !== "string") return null;
  const descriptions = Array.isArray(raw.descriptions) ? (raw.descriptions as Array<{ lang?: unknown; name?: unknown }>) : [];
  const ru = descriptions.find((d) => d.lang === "ru");
  return {
    id: String(id),
    dateTimeFrom,
    nameRu: typeof ru?.name === "string" ? ru.name : "",
  };
}

async function fetchEventsPage(cfg: TicketproConfig, session: TicketproSession, from: number) {
  const qs = new URLSearchParams({
    client_id: String(session.clientId),
    min: String(from),
    max: String(from + EVENTS_PAGE_SIZE - 1),
    show_status: "false",
    show_statistic: "false",
  });
  const url = `${cfg.baseUrl}/get-events-list/${encodeURIComponent(session.sessionId)}?${qs.toString()}`;
  const { status, json } = await request(url, { method: "GET" });
  if (status === 401 || status === 403) throw new TicketproError("AUTH", "Ticketpro: сессия не принята");
  if (status < 200 || status >= 300) throw new TicketproError("HTTP", `Ticketpro get-events-list: HTTP ${status}`);
  const parsed = eventsPageSchema.safeParse(json);
  if (!parsed.success) throw new TicketproError("BAD_RESPONSE", "Ticketpro get-events-list: неожиданный ответ");
  return { allCount: parsed.data.all_count ?? 0, events: parsed.data.events ?? [] };
}

async function fetchAllEventsOnce(cfg: TicketproConfig, session: TicketproSession): Promise<TicketproEvent[]> {
  const out: TicketproEvent[] = [];
  let allCount = 0;
  for (let from = 1; from <= EVENTS_MAX; from += EVENTS_PAGE_SIZE) {
    const page = await fetchEventsPage(cfg, session, from);
    if (from === 1) allCount = page.allCount;
    if (page.events.length === 0) break;
    for (const raw of page.events) {
      const ev = parseEvent(raw);
      if (ev) out.push(ev);
    }
    if (from + EVENTS_PAGE_SIZE - 1 >= allCount) break;
  }
  return out;
}

/**
 * Все мероприятия Ticketpro (постранично, кэш 10 мин).
 * При истёкшей сессии логинится заново и повторяет один раз.
 */
export async function listTicketproEvents(): Promise<TicketproEvent[]> {
  const cfg = getTicketproConfig();
  if (!cfg) throw new TicketproError("NOT_CONFIGURED", "Ticketpro не настроен");

  const cached = state.eventsCache;
  if (cached && Date.now() - cached.at < EVENTS_CACHE_MS) return cached.value;

  const run = async (): Promise<TicketproEvent[]> => {
    const session = await getSession(cfg);
    try {
      return await fetchAllEventsOnce(cfg, session);
    } catch (err) {
      if (shouldReloginOnError(err)) {
        const fresh = await getSession(cfg, session.sessionId);
        return fetchAllEventsOnce(cfg, fresh);
      }
      throw err;
    }
  };

  const value = await run();
  state.eventsCache = { at: Date.now(), value };
  return value;
}
const g = globalThis as unknown as { __ticketpro?: GlobalTicketpro };
const state: GlobalTicketpro = (g.__ticketpro ??= { statCache: new Map() });

/**
 * Одна сессия на процесс (с TTL); параллельные запросы ждут один и тот же логин.
 * Если передан staleSessionId и в кэше уже более новая сессия — возвращаем её без повторного логина,
 * чтобы параллельные запросы не сбрасывали сессию друг друга.
 */
async function getSession(cfg: TicketproConfig, staleSessionId?: string): Promise<TicketproSession> {
  const freshByTtl =
    state.session != null &&
    state.sessionAt != null &&
    Date.now() - state.sessionAt < SESSION_TTL_MS;

  if (freshByTtl && state.session && state.session.sessionId !== staleSessionId) {
    return state.session;
  }

  if (staleSessionId && state.session?.sessionId === staleSessionId) {
    state.session = undefined;
    state.sessionAt = undefined;
  }

  if (!state.loginInFlight) {
    state.loginInFlight = loginTicketpro(cfg)
      .then((s) => {
        state.session = s;
        state.sessionAt = Date.now();
        return s;
      })
      .finally(() => {
        state.loginInFlight = undefined;
      });
  }
  return state.loginInFlight;
}

async function fetchEventStatOnce(
  cfg: TicketproConfig,
  session: TicketproSession,
  eventId: string,
): Promise<TicketproEventStat> {
  const qs = new URLSearchParams({ client_id: String(session.clientId), event_id: eventId });
  const url = `${cfg.baseUrl}/get-event-stat/${encodeURIComponent(session.sessionId)}?${qs.toString()}`;
  const { status, json } = await request(url, { method: "GET" });
  if (status === 401 || status === 403) throw new TicketproError("AUTH", "Ticketpro: сессия не принята");
  if (status < 200 || status >= 300) throw new TicketproError("HTTP", `Ticketpro get-event-stat: HTTP ${status}`);
  const parsed = eventStatResponseSchema.safeParse(json);
  if (!parsed.success) throw new TicketproError("BAD_RESPONSE", "Ticketpro get-event-stat: неожиданный ответ");
  return {
    freeCount: parsed.data.free_count,
    soldCount: parsed.data.sold_count,
    soldCashlessCount: parsed.data.sold_cashless_count,
    notPaidCashlessCount: parsed.data.not_payed_cashless_count,
  };
}

/**
 * Статистика мероприятия с кэшем 30 с.
 * При истёкшей сессии (401/403) логинится заново и повторяет запрос один раз.
 * При сетевой ошибке или таймауте повторяет один раз.
 */
export async function getTicketproEventStat(eventId: string): Promise<TicketproEventStat> {
  const cfg = getTicketproConfig();
  if (!cfg) throw new TicketproError("NOT_CONFIGURED", "Ticketpro не настроен");

  const cache = (state.statCache ??= new Map());
  const hit = cache.get(eventId);
  if (hit && Date.now() - hit.at < STATS_CACHE_MS) return hit.value;

  const inflight = (state.statInflight ??= new Map());
  const pending = inflight.get(eventId);
  if (pending) return pending;

  const run = async (): Promise<TicketproEventStat> => {
    const session = await getSession(cfg);
    try {
      return await fetchEventStatOnce(cfg, session, eventId);
    } catch (err) {
      if (shouldReloginOnError(err)) {
        const fresh = await getSession(cfg, session.sessionId);
        return fetchEventStatOnce(cfg, fresh, eventId);
      }
      throw err;
    }
  };

  const fetchFresh = async (): Promise<TicketproEventStat> => {
    let value: TicketproEventStat;
    try {
      value = await run();
    } catch (err) {
      if (err instanceof TicketproError && (err.code === "NETWORK" || err.code === "TIMEOUT")) {
        value = await run();
      } else {
        throw err;
      }
    }
    cache.set(eventId, { at: Date.now(), value });
    return value;
  };

  const promise = fetchFresh().finally(() => {
    inflight.delete(eventId);
  });
  inflight.set(eventId, promise);
  return promise;
}

function cachedTicketproSoldCount(eventId: string): number | null {
  const hit = state.statCache?.get(eventId);
  return hit ? ticketproOccupiedCount(hit.value) : null;
}

/**
 * Оплаченные в Ticketpro (sold_count + sold_cashless_count, как в /admin/occupancy).
 * Нет id, нет конфига, ошибка без кэша — 0, чтобы не ронять витрину.
 */
export async function getTicketproSoldCountSafe(
  eventId: string | null | undefined,
): Promise<number> {
  const id = eventId?.trim();
  if (!id || !getTicketproConfig()) return 0;
  try {
    return ticketproOccupiedCount(await getTicketproEventStat(id));
  } catch (err) {
    const stale = cachedTicketproSoldCount(id);
    if (stale != null) return stale;
    console.error("[ticketpro] sold count", err instanceof TicketproError ? err.code : "UNKNOWN");
    return 0;
  }
}

/** Только кэш, без запроса. Для календаря на все даты. */
export function getTicketproSoldCountCached(eventId: string | null | undefined): number {
  const id = eventId?.trim();
  if (!id) return 0;
  return cachedTicketproSoldCount(id) ?? 0;
}

async function poolMap<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return;
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++]!;
      await fn(item);
    }
  });
  await Promise.all(workers);
}

/** Map<slotId, занятость Ticketpro>. fetch — запрос (чекаут, день); cached — только кэш (календарь). */
export async function getTicketproSoldCountsForSlots(
  slots: Array<{ id: string; ticketproEventId: string | null }>,
  mode: "fetch" | "cached" = "fetch",
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (slots.length === 0) return out;
  if (mode === "cached" || !getTicketproConfig()) {
    for (const s of slots) {
      const n = getTicketproSoldCountCached(s.ticketproEventId);
      if (n > 0) out.set(s.id, n);
    }
    return out;
  }

  await poolMap(slots, STAT_FETCH_CONCURRENCY, async (s) => {
    const n = await getTicketproSoldCountSafe(s.ticketproEventId);
    if (n > 0) out.set(s.id, n);
  });
  return out;
}
