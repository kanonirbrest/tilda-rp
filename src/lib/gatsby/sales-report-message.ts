import type { SalesStatsResult } from "@/lib/admin-sales-stats";
import { formatMinorUnits } from "@/lib/money";

/** Текст отчёта о продажах «Ночи в стиле Гэтсби» для Telegram (без разметки). */
export function buildGatsbySalesReportMessage(
  stats: SalesStatsResult,
  now: Date = new Date(),
): string {
  const { rows, totals } = stats.report;
  const stamp = new Intl.DateTimeFormat("ru-RU", {
    timeZone: stats.timezone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);

  const hasQuota = totals.quota != null && !totals.quotaHasUnlimited;
  const lines = [
    "Ночь в стиле Гэтсби: продажи",
    `на ${stamp}`,
    "",
    hasQuota
      ? `Продано: ${totals.sold} из ${totals.quota}`
      : `Продано: ${totals.sold}`,
  ];
  for (const row of rows.filter((r) => r.kind === "tier")) {
    lines.push(`• ${row.label}: ${row.sold}`);
  }

  lines.push("");
  if (hasQuota) {
    const left = Math.max(0, (totals.quota ?? 0) - totals.sold - totals.reserved);
    lines.push(`Осталось: ${left}`);
  }
  lines.push(`Ожидают оплаты: ${totals.reserved}`, `Возвраты: ${totals.refunded}`);

  const promos = rows.filter((r) => r.kind === "promo" && r.sold > 0);
  if (promos.length > 0) {
    lines.push("", "По промокодам (входят в продажи):");
    for (const row of promos) lines.push(`• ${row.label}: ${row.sold}`);
  }

  lines.push("");
  for (const r of stats.revenue) {
    lines.push(`Выручка за вычетом возвратов: ${formatMinorUnits(r.netCents, r.currency)}`);
  }
  return lines.join("\n");
}
