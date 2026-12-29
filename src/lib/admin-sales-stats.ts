import { type OrderStatus, type Prisma, type TicketSource, type TicketTier } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  orderPurchaseDateWhere,
  reportTicketsWhereForDay,
  reportTicketsWhereForPurchasePeriod,
} from "@/lib/admin-day-ticket-filter";
import {
  dateKeyInTz,
  enumerateDateKeys,
  getExhibitionTimezone,
  timeKeyInTz,
  wallDaysUtcRange,
} from "@/lib/exhibition-time";
import {
  DOM_ROZHDESTVA_SALES_CATALOG,
  GROUP_REPORT_ROWS,
  domRozhdestvaReportKey,
  groupReportKey,
} from "@/lib/dom-rozhdestva/sales-skus";
import { isGatsbySlotKind } from "@/lib/gatsby/event";
import { DOM_ROZHDESTVA_SLOT_KIND } from "@/lib/slot-kind";

/** Верхняя граница отчёта, чтобы не выгружать всю историю одним запросом. */
const STATS_RANGE_MAX_DAYS = 366;

export type TierSoldCounts = {
  adult: number;
  child: number;
  concession: number;
  /** Печатные билеты регистрации (всего; в отчёте делятся на взрослый и детский). */
  group: number;
  /** Старые билеты без tier в БД. */
  unknown: number;
  total: number;
};

export type SalesStatsBySlot = {
  slotId: string;
  title: string;
  /** Календарный день сеанса в поясе выставки. */
  dateKey: string;
  timeKey: string;
  adult: number;
  child: number;
  concession: number;
  group: number;
  unknown: number;
  total: number;
};

/** Продажи за календарный день (дата покупки или дата сеанса — как dateBy). */
export type SalesStatsByDay = {
  date: string;
  adult: number;
  child: number;
  concession: number;
  group: number;
  unknown: number;
  total: number;
  paidCents: number;
  groupCents: number;
  refundedCents: number;
  netCents: number;
};

/** Строка отчёта: тип билета или промокод. */
export type SalesReportRow = {
  key: string;
  label: string;
  kind: "tier" | "promo";
  /** Лимит именно этой строки (у промокода — maxUses); null — отдельного лимита нет. */
  quota: number | null;
  reserved: number;
  sold: number;
  refunded: number;
};

export type SalesReport = {
  /** Типы билетов, затем промокоды. Промокоды — разрез продаж, а не дополнение к типам. */
  rows: SalesReportRow[];
  totals: {
    /** Сумма capacity сеансов дня; null — ни у одного сеанса лимита нет. */
    quota: number | null;
    /** Среди сеансов дня есть хотя бы один без лимита мест. */
    quotaHasUnlimited: boolean;
    reserved: number;
    sold: number;
    refunded: number;
  };
};

/** Деньги по оплаченным заказам периода. Считается по заказу, а не по строке типа билета. */
export type SalesRevenue = {
  currency: string;
  /** Сумма оплат (PAID и REFUNDED), до вычета возвратов. Без групповых. */
  paidCents: number;
  /** Номинал групповых (печатных) билетов: цена слота, заказ на 0 ₽. */
  groupCents: number;
  /** Уже возвращено покупателям. */
  refundedCents: number;
  /** paidCents − refundedCents + groupCents. */
  netCents: number;
};

export type SalesStatsDateBy = "slot" | "purchase";

export type SalesStatsResult = {
  timezone: string;
  /** Начало периода. Совпадает с dateFrom. */
  date: string;
  dateFrom: string;
  dateTo: string;
  dateBy: SalesStatsDateBy;
  slotId: string | null;
  slotKind: string | null;
  sold: TierSoldCounts;
  bySlot: SalesStatsBySlot[];
  byDay: SalesStatsByDay[];
  report: SalesReport;
  revenue: SalesRevenue[];
};

function emptyTierCounts(): TierSoldCounts {
  return { adult: 0, child: 0, concession: 0, group: 0, unknown: 0, total: 0 };
}

function addTier(counts: TierSoldCounts, tier: TicketTier | null, source: TicketSource) {
  counts.total += 1;
  if (source === "PRINT") counts.group += 1;
  else if (tier === "ADULT") counts.adult += 1;
  else if (tier === "CHILD") counts.child += 1;
  else if (tier === "CONCESSION") counts.concession += 1;
  else counts.unknown += 1;
}

type SalesTicketRow = {
  tier: TicketTier | null;
  source: TicketSource;
  order: {
    slotId: string;
    slot: { title: string; startsAt: Date };
  };
};

function accumulateSalesSlot(
  map: Map<string, SalesStatsBySlot & { startsAt: Date }>,
  t: SalesTicketRow,
) {
  const sid = t.order.slotId;
  let row = map.get(sid);
  if (!row) {
    row = {
      slotId: sid,
      title: t.order.slot.title,
      dateKey: "",
      timeKey: "",
      startsAt: t.order.slot.startsAt,
      adult: 0,
      child: 0,
      concession: 0,
      group: 0,
      unknown: 0,
      total: 0,
    };
    map.set(sid, row);
  }
  row.total += 1;
  if (t.source === "PRINT") row.group += 1;
  else if (t.tier === "ADULT") row.adult += 1;
  else if (t.tier === "CHILD") row.child += 1;
  else if (t.tier === "CONCESSION") row.concession += 1;
  else row.unknown += 1;
}

type ReportCell = { reserved: number; sold: number; refunded: number };

function emptyCell(): ReportCell {
  return { reserved: 0, sold: 0, refunded: 0 };
}

function bumpCell(cell: ReportCell, status: OrderStatus, refunded: boolean) {
  if (refunded) cell.refunded += 1;
  else if (status === "PAID") cell.sold += 1;
  else if (status === "PENDING") cell.reserved += 1;
}

const TIER_ROWS: { key: string; label: string; tier: TicketTier | null }[] = [
  { key: "tier:ADULT", label: "Взрослый", tier: "ADULT" },
  { key: "tier:CHILD", label: "Детский", tier: "CHILD" },
  { key: "tier:CONCESSION", label: "Льготный", tier: "CONCESSION" },
];

const GATSBY_TIER_ROWS: { key: string; label: string }[] = [
  { key: "tier:CONCESSION", label: "Dress-code Гэтсби" },
  { key: "tier:ADULT", label: "Стандарт" },
];

function tierKey(tier: TicketTier | null): string {
  return tier ? `tier:${tier}` : "tier:UNKNOWN";
}

export async function querySalesStats(params: {
  /** Один день. Используется, если не заданы fromYmd/toYmd. */
  dateYmd?: string | null;
  fromYmd?: string | null;
  toYmd?: string | null;
  slotId?: string | null;
  slotKind?: string | null;
  /** Фильтр периода: по дате сеанса (по умолчанию) или по дате покупки заказа. */
  dateBy?: SalesStatsDateBy;
  /** Весь период: без ограничения по датам (диапазон и лимит 366 дней не применяются). */
  allTime?: boolean;
}): Promise<SalesStatsResult | { error: "INVALID_DATE" | "RANGE_TOO_LONG" }> {
  const tz = getExhibitionTimezone();
  const allTime = Boolean(params.allTime);
  const fromYmd = params.fromYmd?.trim() || params.dateYmd?.trim() || "";
  const toYmd = params.toYmd?.trim() || fromYmd;
  const range = allTime ? null : fromYmd ? wallDaysUtcRange(fromYmd, toYmd, tz) : null;
  if (!allTime && !range) return { error: "INVALID_DATE" };
  if (range && range.dayCount > STATS_RANGE_MAX_DAYS) return { error: "RANGE_TOO_LONG" };

  const slotId = params.slotId?.trim() || null;
  const slotKind = params.slotKind?.trim() || null;
  const dateBy: SalesStatsDateBy = params.dateBy === "purchase" ? "purchase" : "slot";

  const paidStatuses: OrderStatus[] = ["PAID", "REFUNDED"];
  const orderWhere: Prisma.OrderWhereInput =
    dateBy === "purchase" ?
      {
        status: { in: paidStatuses },
        ...(range ? orderPurchaseDateWhere(range) : {}),
        ...(slotKind || slotId ?
          {
            slot: {
              ...(slotKind ? { kind: slotKind } : {}),
              ...(slotId ? { id: slotId } : {}),
            },
          }
        : {}),
      }
    : {
        status: { in: paidStatuses },
        slot: {
          ...(range ? { startsAt: { gte: range.start, lte: range.end } } : {}),
          ...(slotKind ? { kind: slotKind } : {}),
          ...(slotId ? { id: slotId } : {}),
        },
      };

  const ticketsWhere =
    dateBy === "purchase" ?
      reportTicketsWhereForPurchasePeriod(range, slotId, slotKind)
    : reportTicketsWhereForDay(range, slotId, slotKind);

  const slotsPromise =
    dateBy === "purchase" ?
      slotId ?
        prisma.slot.findMany({
          where: { id: slotId, ...(slotKind ? { kind: slotKind } : {}) },
          select: { capacity: true, kind: true },
        })
      : Promise.resolve([] as { capacity: number | null; kind: string }[])
    : prisma.slot.findMany({
        where: {
          ...(range ? { startsAt: { gte: range.start, lte: range.end } } : {}),
          ...(slotKind ? { kind: slotKind } : {}),
          ...(slotId ? { id: slotId } : {}),
        },
        select: { capacity: true, kind: true },
      });

  const [tickets, slots, paidOrders] = await Promise.all([
    prisma.ticket.findMany({
      where: ticketsWhere,
      select: {
        tier: true,
        source: true,
        refundedAt: true,
        order: {
          select: {
            status: true,
            paidAt: true,
            createdAt: true,
            slotId: true,
            lines: { select: { tier: true, unitPriceCents: true } },
            slot: { select: { title: true, startsAt: true, kind: true } },
            clubPromoCode: true,
            promoCode: { select: { code: true, maxUses: true } },
          },
        },
      },
    }),
    slotsPromise,
    prisma.order.findMany({
      where: orderWhere,
      select: {
        amountCents: true,
        subtotalCents: true,
        refundedCents: true,
        currency: true,
        paidAt: true,
        createdAt: true,
        tickets: { select: { source: true }, take: 1 },
        slot: { select: { startsAt: true } },
      },
    }),
  ]);

  const sold = emptyTierCounts();
  const slotMap = new Map<string, SalesStatsBySlot & { startsAt: Date }>();
  const dayKeys = range ? (enumerateDateKeys(range.from, range.to) ?? [range.from]) : [];
  const dayMap = new Map<
    string,
    TierSoldCounts & { paidCents: number; groupCents: number; refundedCents: number }
  >();
  for (const key of dayKeys) {
    dayMap.set(key, { ...emptyTierCounts(), paidCents: 0, groupCents: 0, refundedCents: 0 });
  }
  // За весь период дни не перечисляются заранее — бакеты создаются по фактическим датам данных.
  const dayBucketFor = (date: Date) => {
    const key = dateKeyInTz(date, tz);
    let bucket = dayMap.get(key);
    if (!bucket && allTime) {
      bucket = { ...emptyTierCounts(), paidCents: 0, groupCents: 0, refundedCents: 0 };
      dayMap.set(key, bucket);
    }
    return bucket;
  };
  const tierCells = new Map<string, ReportCell>();
  const extraTierLabels = new Map<string, string>();
  const promoCells = new Map<
    string,
    ReportCell & { label: string; quota: number | null; sort: number }
  >();
  const drCategoryOrder = new Map(
    DOM_ROZHDESTVA_SALES_CATALOG.map((row, index) => [row.key, index]),
  );
  const drCatalog =
    slotKind === DOM_ROZHDESTVA_SLOT_KIND ||
    (slots.length > 0 && slots.every((slot) => slot.kind === DOM_ROZHDESTVA_SLOT_KIND)) ||
    (slots.length === 0 &&
      tickets.length > 0 &&
      tickets.every((ticket) => ticket.order?.slot.kind === DOM_ROZHDESTVA_SLOT_KIND));
  const gatsbyCatalog =
    isGatsbySlotKind(slotKind) ||
    (slots.length > 0 && slots.every((slot) => isGatsbySlotKind(slot.kind))) ||
    (slots.length === 0 &&
      tickets.length > 0 &&
      tickets.every((ticket) => isGatsbySlotKind(ticket.order?.slot.kind)));

  for (const t of tickets) {
    if (!t.order) continue;
    const status = t.order.status;
    const refunded = t.refundedAt != null;

    const reportRow =
      t.source === "PRINT" ?
        groupReportKey(t.tier)
      : drCatalog ?
        domRozhdestvaReportKey({
          tier: t.tier,
          lines: t.order.lines,
          slotStartsAt: t.order.slot.startsAt,
          orderCreatedAt: t.order.createdAt,
          timeZone: tz,
        })
      : { key: tierKey(t.tier), label: "" };
    const tKey = reportRow.key;
    if (drCatalog && !DOM_ROZHDESTVA_SALES_CATALOG.some((row) => row.key === tKey)) {
      extraTierLabels.set(tKey, reportRow.label);
    }
    let tierCell = tierCells.get(tKey);
    if (!tierCell) {
      tierCell = emptyCell();
      tierCells.set(tKey, tierCell);
    }
    bumpCell(tierCell, status, refunded);

    const promoLabel = t.order.promoCode?.code ?? t.order.clubPromoCode;
    if (promoLabel) {
      const promoKey = drCatalog ? `${tKey}::${promoLabel}` : promoLabel;
      let promoCell = promoCells.get(promoKey);
      if (!promoCell) {
        promoCell = {
          ...emptyCell(),
          label: drCatalog ? `${reportRow.label} с промокодом ${promoLabel}` : promoLabel,
          quota: drCatalog ? null : (t.order.promoCode?.maxUses ?? null),
          sort: drCatalog
            ? (drCategoryOrder.get(tKey) ?? DOM_ROZHDESTVA_SALES_CATALOG.length)
            : 0,
        };
        promoCells.set(promoKey, promoCell);
      }
      bumpCell(promoCell, status, refunded);
    }

    if (status === "PAID" && !refunded) {
      addTier(sold, t.tier, t.source);
      if (!slotId) accumulateSalesSlot(slotMap, { ...t, order: t.order });
      const dayAt =
        dateBy === "purchase" ? (t.order.paidAt ?? t.order.createdAt) : t.order.slot.startsAt;
      const dayBucket = dayBucketFor(dayAt);
      if (dayBucket) addTier(dayBucket, t.tier, t.source);
    }
  }

  const bySlot = [...slotMap.values()]
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((row) => ({
      slotId: row.slotId,
      title: row.title,
      dateKey: dateKeyInTz(row.startsAt, tz),
      timeKey: timeKeyInTz(row.startsAt, tz),
      adult: row.adult,
      child: row.child,
      concession: row.concession,
      group: row.group,
      unknown: row.unknown,
      total: row.total,
    }));

  const tierRowDefs = drCatalog
    ? DOM_ROZHDESTVA_SALES_CATALOG
    : gatsbyCatalog
      ? GATSBY_TIER_ROWS
      : TIER_ROWS.map((row) => ({ key: row.key, label: row.label }));
  const rows: SalesReportRow[] = tierRowDefs.map((r) => {
    const cell = tierCells.get(r.key) ?? emptyCell();
    return { key: r.key, label: r.label, kind: "tier" as const, quota: null, ...cell };
  });

  if (!drCatalog) {
    const unknownCell = tierCells.get("tier:UNKNOWN");
    if (unknownCell) {
      rows.push({
        key: "tier:UNKNOWN",
        label: "Без типа",
        kind: "tier",
        quota: null,
        ...unknownCell,
      });
    }
    for (const groupRow of GROUP_REPORT_ROWS) {
      const groupCell = tierCells.get(groupRow.key);
      if (!groupCell) continue;
      rows.push({ ...groupRow, kind: "tier", quota: null, ...groupCell });
    }
  } else {
    for (const [key, label] of extraTierLabels) {
      const cell = tierCells.get(key) ?? emptyCell();
      rows.push({ key, label, kind: "tier", quota: null, ...cell });
    }
  }

  for (const [code, cell] of [...promoCells.entries()].sort((a, b) => {
    const byCategory = a[1].sort - b[1].sort;
    if (byCategory !== 0) return byCategory;
    return a[1].label.localeCompare(b[1].label, "ru");
  })) {
    rows.push({
      key: `promo:${code}`,
      label: cell.label,
      kind: "promo",
      quota: cell.quota,
      reserved: cell.reserved,
      sold: cell.sold,
      refunded: cell.refunded,
    });
  }

  let quotaSum = 0;
  let quotaHasUnlimited = false;
  let quotaHasLimit = false;
  for (const s of slots) {
    if (s.capacity == null) quotaHasUnlimited = true;
    else {
      quotaHasLimit = true;
      quotaSum += s.capacity;
    }
  }

  const totals = rows
    .filter((r) => r.kind === "tier")
    .reduce(
      (acc, r) => ({
        reserved: acc.reserved + r.reserved,
        sold: acc.sold + r.sold,
        refunded: acc.refunded + r.refunded,
      }),
      { reserved: 0, sold: 0, refunded: 0 },
    );

  const revenueByCurrency = new Map<
    string,
    { paidCents: number; groupCents: number; refundedCents: number }
  >();
  for (const order of paidOrders) {
    const currency = order.currency?.trim() || "BYN";
    const bucket = revenueByCurrency.get(currency) ?? {
      paidCents: 0,
      groupCents: 0,
      refundedCents: 0,
    };
    const isPrint = order.tickets.some((ticket) => ticket.source === "PRINT");
    if (isPrint) {
      bucket.groupCents += order.subtotalCents;
    } else {
      bucket.paidCents += order.amountCents;
      bucket.refundedCents += Math.max(0, order.refundedCents);
    }
    revenueByCurrency.set(currency, bucket);
    const dayAt = dateBy === "purchase" ? (order.paidAt ?? order.createdAt) : order.slot.startsAt;
    const dayBucket = dayBucketFor(dayAt);
    if (dayBucket) {
      if (isPrint) dayBucket.groupCents += order.subtotalCents;
      else {
        dayBucket.paidCents += order.amountCents;
        dayBucket.refundedCents += Math.max(0, order.refundedCents);
      }
    }
  }
  const revenue: SalesRevenue[] =
    revenueByCurrency.size > 0 ?
      [...revenueByCurrency.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([currency, bucket]) => ({
          currency,
          paidCents: bucket.paidCents,
          groupCents: bucket.groupCents,
          refundedCents: bucket.refundedCents,
          netCents: Math.max(0, bucket.paidCents - bucket.refundedCents) + bucket.groupCents,
        }))
    : [{ currency: "BYN", paidCents: 0, groupCents: 0, refundedCents: 0, netCents: 0 }];

  const sortedDayKeys = range ? dayKeys : [...dayMap.keys()].sort();
  const byDay: SalesStatsByDay[] = sortedDayKeys.map((date) => {
    const bucket = dayMap.get(date)!;
    return {
      date,
      adult: bucket.adult,
      child: bucket.child,
      concession: bucket.concession,
      group: bucket.group,
      unknown: bucket.unknown,
      total: bucket.total,
      paidCents: bucket.paidCents,
      groupCents: bucket.groupCents,
      refundedCents: bucket.refundedCents,
      netCents: Math.max(0, bucket.paidCents - bucket.refundedCents) + bucket.groupCents,
    };
  });

  return {
    timezone: tz,
    date: range?.from ?? sortedDayKeys[0] ?? "",
    dateFrom: range?.from ?? sortedDayKeys[0] ?? "",
    dateTo: range?.to ?? sortedDayKeys[sortedDayKeys.length - 1] ?? "",
    dateBy,
    slotId,
    slotKind,
    sold,
    bySlot,
    byDay,
    revenue,
    report: {
      rows,
      totals: {
        quota: quotaHasLimit ? quotaSum : null,
        quotaHasUnlimited,
        ...totals,
      },
    },
  };
}
