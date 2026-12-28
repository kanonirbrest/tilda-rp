/** Календарные ключи YYYY-MM-DD как «стенные» даты, без UTC-сдвига. */

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseYmd(ymd: string): Date | undefined {
  const m = YMD.exec(ymd);
  if (!m) return undefined;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function toYmd(date: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function todayDateKey(): string {
  return toYmd(new Date());
}

export function formatDateKeyShort(dateKey: string): string {
  const dt = parseYmd(dateKey);
  if (!dt) return dateKey;
  return dt.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
}

export function formatDateChipWeekday(dateKey: string): string {
  const dt = parseYmd(dateKey);
  if (!dt) return "";
  return dt.toLocaleDateString("ru-RU", { weekday: "short" }).replace(".", "").toLowerCase();
}

export function formatDateChipDay(dateKey: string): string {
  const m = YMD.exec(dateKey);
  if (!m) return dateKey;
  return String(Number(m[3]));
}

export function formatMonthGroupLabel(dateKey: string): string {
  const dt = parseYmd(dateKey);
  if (!dt) return dateKey;
  const monthStart = new Date(dt.getFullYear(), dt.getMonth(), 1);
  return monthStart.toLocaleDateString("ru-RU", { month: "long", year: "numeric" });
}

/** Подпись месяца без «г.» — «январь 2027». */
export function formatMonthCaption(dateKey: string): string {
  const dt = parseYmd(dateKey);
  if (!dt) return dateKey;
  const month = dt.toLocaleDateString("ru-RU", { month: "long" });
  return `${month} ${dt.getFullYear()}`;
}

export const WEEKDAY_LABELS_MON = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"] as const;

export function monthKey(ymd: string): string {
  return ymd.slice(0, 7);
}

export function monthCalendarCells(anchorYmd: string): { key: string; inMonth: boolean }[] {
  const anchor = parseYmd(anchorYmd);
  if (!anchor) return [];
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const padStart = (new Date(year, month, 1).getDay() + 6) % 7;
  const lastDate = new Date(year, month + 1, 0).getDate();
  const total = Math.ceil((padStart + lastDate) / 7) * 7;
  const cells: { key: string; inMonth: boolean }[] = [];
  for (let i = 0; i < total; i += 1) {
    const dt = new Date(year, month, i - padStart + 1);
    cells.push({ key: toYmd(dt), inMonth: dt.getMonth() === month });
  }
  return cells;
}

function uniqueMonths(dates: string[]): string[] {
  return [...new Set(dates.map(monthKey))].sort();
}

export function neighborSessionMonth(
  dates: string[],
  viewMonth: string,
  dir: -1 | 1,
): string | null {
  const months = uniqueMonths(dates);
  if (months.length === 0) return null;
  const idx = months.indexOf(viewMonth);
  if (idx >= 0) {
    const next = idx + dir;
    return next >= 0 && next < months.length ? months[next]! : null;
  }
  if (dir === 1) return months.find((m) => m > viewMonth) ?? null;
  for (let i = months.length - 1; i >= 0; i -= 1) {
    const m = months[i]!;
    if (m < viewMonth) return m;
  }
  return null;
}

export function firstSessionInMonth(dates: string[], month: string): string | null {
  let best: string | null = null;
  for (const d of dates) {
    if (!d.startsWith(month)) continue;
    if (!best || d < best) best = d;
  }
  return best;
}

export function lastSessionInMonth(dates: string[], month: string): string | null {
  let best: string | null = null;
  for (const d of dates) {
    if (!d.startsWith(month)) continue;
    if (!best || d > best) best = d;
  }
  return best;
}

export function formatDateRangeLabel(from: string, to: string): string {
  if (from === to) return formatDateKeyShort(from);
  const fromYear = from.slice(0, 4);
  const toYear = to.slice(0, 4);
  if (fromYear !== toYear) {
    return `${formatDateKeyShort(from)} ${fromYear} — ${formatDateKeyShort(to)} ${toYear}`;
  }
  return `${formatDateKeyShort(from)} — ${formatDateKeyShort(to)}`;
}

export function neighborSessionDate(dates: string[], selectedDate: string, dir: -1 | 1): string | null {
  if (dates.length === 0) return null;
  const idx = dates.indexOf(selectedDate);
  if (idx >= 0) {
    const next = idx + dir;
    return next >= 0 && next < dates.length ? dates[next]! : null;
  }
  if (dir === 1) return dates.find((d) => d > selectedDate) ?? null;
  for (let i = dates.length - 1; i >= 0; i -= 1) {
    const d = dates[i]!;
    if (d < selectedDate) return d;
  }
  return null;
}
