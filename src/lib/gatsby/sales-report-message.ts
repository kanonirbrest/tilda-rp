import type { SalesStatsResult } from "@/lib/admin-sales-stats";
import { formatMinorUnits } from "@/lib/money";

function formatEventSection(
  title: string,
  stats: SalesStatsResult,
  options?: { includeTiers?: boolean },
): string[] {
  const { rows, totals } = stats.report;
  const hasQuota = totals.quota != null && !totals.quotaHasUnlimited;
  const lines = [
    `${title}:`,
    hasQuota
      ? `Продано: ${totals.sold} из ${totals.quota}`
      : `Продано: ${totals.sold}`,
  ];

  if (options?.includeTiers) {
    for (const row of rows.filter((r) => r.kind === "tier")) {
      lines.push(`• ${row.label}: ${row.sold}`);
    }
  }

  if (hasQuota) {
    const left = Math.max(0, (totals.quota ?? 0) - totals.sold - totals.reserved);
    lines.push(`Осталось: ${left}`);
  }
  lines.push(`Ожидают оплаты: ${totals.reserved}`, `Возвраты: ${totals.refunded}`);

  const promos = rows.filter((r) => r.kind === "promo" && r.sold > 0);
  if (promos.length > 0) {
    lines.push("По промокодам (входят в продажи):");
    for (const row of promos) lines.push(`• ${row.label}: ${row.sold}`);
  }

  for (const r of stats.revenue) {
    lines.push(`Выручка за вычетом возвратов: ${formatMinorUnits(r.netCents, r.currency)}`);
  }

  return lines;
}

/** Текст отчёта о продажах для Telegram (Гэтсби, Оркестр и общий итог Дома Рождества). */
export function buildGatsbySalesReportMessage(
  gatsbyStats: SalesStatsResult,
  symphonyStats: SalesStatsResult,
  domRozhdestvaSoldTotal: number,
  now: Date = new Date(),
): string {
  const stamp = new Intl.DateTimeFormat("ru-RU", {
    timeZone: gatsbyStats.timezone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);

  const drTotalFormatted = new Intl.NumberFormat("ru-RU").format(domRozhdestvaSoldTotal);

  const lines = [
    `Продажи на ${stamp}`,
    "",
    ...formatEventSection("Ночь в стиле Гэтсби", gatsbyStats, { includeTiers: true }),
    "",
    ...formatEventSection("Симфонический оркестр", symphonyStats),
    "",
    `Дом Рождества: продано всего ${drTotalFormatted}`,
  ];

  return lines.join("\n");
}
