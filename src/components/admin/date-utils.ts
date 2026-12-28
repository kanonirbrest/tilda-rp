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

/** Дата как в обычном пикере: 28.12.2026 */
export function formatDateKeyNumeric(dateKey: string): string {
  const dt = parseYmd(dateKey);
  if (!dt) return dateKey;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(dt.getDate())}.${p(dt.getMonth() + 1)}.${dt.getFullYear()}`;
}

/** Подпись месяца без «г.» — «январь 2027». */
export function formatMonthCaption(date: Date): string {
  const month = date.toLocaleDateString("ru-RU", { month: "long" });
  return `${month} ${date.getFullYear()}`;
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
