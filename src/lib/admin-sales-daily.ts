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
  wallDaysUtcRange,
} from "@/lib/exhibition-time";
import {
  DOM_ROZHDESTVA_SALES_OPENS,
  listDomRozhdestvaSessions,
} from "@/lib/dom-rozhdestva/schedule";
import { DOM_ROZHDESTVA_SLOT_KIND, isDomRozhdestvaFamilyKind } from "@/lib/slot-kind";
import type { SalesStatsDateBy } from "@/lib/admin-sales-stats";

const STATS_RANGE_MAX_DAYS = 366;

export type SalesDailyCounts = {
  adult: number;
  child: number;
  concession: number;
  group: number;
  unknown: number;
  total: number;
};

export type SalesDailyPoint = SalesDailyCounts & {
  date: string;
  paidCents: number;
  groupCents: number;
  refundedCents: number;
  netCents: number;
  cumulativeTotal: number;
  cumulativeNetCents: number;
};

export type SalesDailyResult = {
  timezone: string;
  dateFrom: string;
  dateTo: string;
  dateBy: SalesStatsDateBy;
  slotKind: string;
  currency: string;
  days: SalesDailyPoint[];
  totals: SalesDailyCounts & {
    paidCents: number;
    groupCents: number;
    refundedCents: number;
    netCents: number;
  };
  peak: { date: string; total: number; netCents: number } | null;
};

function emptyCounts(): SalesDailyCounts {
  return { adult: 0, child: 0, concession: 0, group: 0, unknown: 0, total: 0 };
}

function addTicket(counts: SalesDailyCounts, tier: TicketTier | null, source: TicketSource) {
  counts.total += 1;
  if (source === "PRINT") counts.group += 1;
  else if (tier === "ADULT") counts.adult += 1;
  else if (tier === "CHILD") counts.child += 1;
  else if (tier === "CONCESSION") counts.concession += 1;
  else counts.unknown += 1;
}

function scheduleDateBounds(): { from: string; to: string } {
  const dates = listDomRozhdestvaSessions().map((session) => session.date);
  let from = dates[0] ?? DOM_ROZHDESTVA_SALES_OPENS.date;
  let to = from;
  for (const date of dates) {
    if (date < from) from = date;
    if (date > to) to = date;
  }
  return { from, to };
}

async function slotDateBounds(slotKind: string, tz: string): Promise<{ from: string; to: string }> {
  const slots = await prisma.slot.findMany({
    where: { kind: slotKind },
    select: { startsAt: true },
    orderBy: { startsAt: "asc" },
  });
  if (slots.length === 0) {
    return slotKind === DOM_ROZHDESTVA_SLOT_KIND ?
        scheduleDateBounds()
      : { from: dateKeyInTz(new Date(), tz), to: dateKeyInTz(new Date(), tz) };
  }
  return {
    from: dateKeyInTz(slots[0]!.startsAt, tz),
    to: dateKeyInTz(slots[slots.length - 1]!.startsAt, tz),
  };
}

async function resolveRange(params: {
  fromYmd?: string | null;
  toYmd?: string | null;
  dateBy: SalesStatsDateBy;
  slotKind: string;
  tz: string;
}): Promise<{ from: string; to: string } | { error: "INVALID_DATE" | "RANGE_TOO_LONG" }> {
  const fromYmd = params.fromYmd?.trim() || "";
  const toYmd = params.toYmd?.trim() || fromYmd;
  if (fromYmd) {
    const range = wallDaysUtcRange(fromYmd, toYmd, params.tz);
    if (!range) return { error: "INVALID_DATE" };
    if (range.dayCount > STATS_RANGE_MAX_DAYS) return { error: "RANGE_TOO_LONG" };
    return { from: range.from, to: range.to };
  }

  const bounds = await slotDateBounds(params.slotKind, params.tz);
  const today = dateKeyInTz(new Date(), params.tz);
  if (params.dateBy === "purchase") {
    const from =
      isDomRozhdestvaFamilyKind(params.slotKind) ? DOM_ROZHDESTVA_SALES_OPENS.date : bounds.from;
    const to = today < bounds.to ? today : bounds.to;
    const resolved = from <= to ? { from, to } : { from, to: from };
    const span = wallDaysUtcRange(resolved.from, resolved.to, params.tz);
    if (!span) return { error: "INVALID_DATE" };
    if (span.dayCount > STATS_RANGE_MAX_DAYS) return { error: "RANGE_TOO_LONG" };
    return resolved;
  }
  const span = wallDaysUtcRange(bounds.from, bounds.to, params.tz);
  if (!span) return { error: "INVALID_DATE" };
  if (span.dayCount > STATS_RANGE_MAX_DAYS) return { error: "RANGE_TOO_LONG" };
  return bounds;
}

export async function querySalesDaily(params: {
  fromYmd?: string | null;
  toYmd?: string | null;
  slotKind?: string | null;
  dateBy?: SalesStatsDateBy;
}): Promise<SalesDailyResult | { error: "INVALID_DATE" | "RANGE_TOO_LONG" }> {
  const tz = getExhibitionTimezone();
  const slotKind = params.slotKind?.trim() || DOM_ROZHDESTVA_SLOT_KIND;
  const dateBy: SalesStatsDateBy = params.dateBy === "slot" ? "slot" : "purchase";
  const resolved = await resolveRange({
    fromYmd: params.fromYmd,
    toYmd: params.toYmd,
    dateBy,
    slotKind,
    tz,
  });
  if ("error" in resolved) return resolved;

  const range = wallDaysUtcRange(resolved.from, resolved.to, tz);
  if (!range) return { error: "INVALID_DATE" };
  const keys = enumerateDateKeys(range.from, range.to);
  if (!keys) return { error: "INVALID_DATE" };

  const paidStatuses: OrderStatus[] = ["PAID", "REFUNDED"];
  const orderWhere: Prisma.OrderWhereInput =
    dateBy === "purchase" ?
      {
        status: { in: paidStatuses },
        ...orderPurchaseDateWhere(range),
        slot: { kind: slotKind },
      }
    : {
        status: { in: paidStatuses },
        slot: {
          kind: slotKind,
          startsAt: { gte: range.start, lte: range.end },
        },
      };

  const ticketsWhere =
    dateBy === "purchase" ?
      reportTicketsWhereForPurchasePeriod(range, null, slotKind)
    : reportTicketsWhereForDay(range, null, slotKind);

  const [tickets, paidOrders] = await Promise.all([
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
            slot: { select: { startsAt: true } },
          },
        },
      },
    }),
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

  const buckets = new Map<
    string,
    SalesDailyCounts & { paidCents: number; groupCents: number; refundedCents: number }
  >();
  for (const key of keys) {
    buckets.set(key, { ...emptyCounts(), paidCents: 0, groupCents: 0, refundedCents: 0 });
  }

  for (const ticket of tickets) {
    if (!ticket.order) continue;
    if (ticket.order.status !== "PAID" || ticket.refundedAt != null) continue;
    const at =
      dateBy === "purchase" ?
        (ticket.order.paidAt ?? ticket.order.createdAt)
      : ticket.order.slot.startsAt;
    const key = dateKeyInTz(at, tz);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    addTicket(bucket, ticket.tier, ticket.source);
  }

  let currency = "BYN";
  for (const order of paidOrders) {
    currency = order.currency?.trim() || currency;
    const at = dateBy === "purchase" ? (order.paidAt ?? order.createdAt) : order.slot.startsAt;
    const key = dateKeyInTz(at, tz);
    const bucket = buckets.get(key);
    if (!bucket) continue;
    if (order.tickets.some((ticket) => ticket.source === "PRINT")) {
      bucket.groupCents += order.subtotalCents;
    } else {
      bucket.paidCents += order.amountCents;
      bucket.refundedCents += Math.max(0, order.refundedCents);
    }
  }

  const days: SalesDailyPoint[] = [];
  const totals = {
    ...emptyCounts(),
    paidCents: 0,
    groupCents: 0,
    refundedCents: 0,
    netCents: 0,
  };
  let peak: SalesDailyResult["peak"] = null;
  let cumulativeTotal = 0;
  let cumulativeNetCents = 0;

  for (const key of keys) {
    const bucket = buckets.get(key)!;
    const netCents = Math.max(0, bucket.paidCents - bucket.refundedCents) + bucket.groupCents;
    cumulativeTotal += bucket.total;
    cumulativeNetCents += netCents;
    days.push({
      date: key,
      adult: bucket.adult,
      child: bucket.child,
      concession: bucket.concession,
      group: bucket.group,
      unknown: bucket.unknown,
      total: bucket.total,
      paidCents: bucket.paidCents,
      groupCents: bucket.groupCents,
      refundedCents: bucket.refundedCents,
      netCents,
      cumulativeTotal,
      cumulativeNetCents,
    });
    totals.adult += bucket.adult;
    totals.child += bucket.child;
    totals.concession += bucket.concession;
    totals.group += bucket.group;
    totals.unknown += bucket.unknown;
    totals.total += bucket.total;
    totals.paidCents += bucket.paidCents;
    totals.groupCents += bucket.groupCents;
    totals.refundedCents += bucket.refundedCents;
    if (peak == null || bucket.total > peak.total || (bucket.total === peak.total && netCents > peak.netCents)) {
      peak = { date: key, total: bucket.total, netCents };
    }
  }
  totals.netCents = Math.max(0, totals.paidCents - totals.refundedCents) + totals.groupCents;
  if (peak && peak.total === 0) peak = null;

  return {
    timezone: tz,
    dateFrom: range.from,
    dateTo: range.to,
    dateBy,
    slotKind,
    currency,
    days,
    totals,
    peak,
  };
}
