import { prisma } from "@/lib/prisma";
import { paidActiveTicketsWhereForDay } from "@/lib/admin-day-ticket-filter";
import {
  dateKeyInTz,
  getExhibitionTimezone,
  timeKeyInTz,
  wallDaysUtcRange,
} from "@/lib/exhibition-time";

const STATS_RANGE_MAX_DAYS = 366;

export type CheckInStatsStatus = "all" | "checked_in" | "not_checked_in";

export type CheckInStatsBySlot = {
  slotId: string;
  title: string;
  dateKey: string;
  timeKey: string;
  ticketsTotal: number;
  ticketsCheckedIn: number;
  ticketsNotCheckedIn: number;
  peopleTotal: number;
  peopleCheckedIn: number;
  peopleNotCheckedIn: number;
};

export type CheckInStatsResult = {
  timezone: string;
  /** Начало периода. Совпадает с dateFrom. */
  date: string;
  dateFrom: string;
  dateTo: string;
  slotId: string | null;
  slotKind: string | null;
  status: CheckInStatsStatus;
  ticketsTotal: number;
  ticketsCheckedIn: number;
  ticketsNotCheckedIn: number;
  peopleTotal: number;
  peopleCheckedIn: number;
  peopleNotCheckedIn: number;
  /** Билеты по выбранному фильтру status. */
  countTickets: number;
  /** Люди (admissionCount) по выбранному фильтру status. */
  countPeople: number;
  bySlot: CheckInStatsBySlot[];
};

type TicketRow = {
  usedAt: Date | null;
  admissionCount: number;
  order: {
    slotId: string;
    slot: { title: string; startsAt: Date };
  };
};

function accumulateSlot(
  map: Map<string, CheckInStatsBySlot & { startsAt: Date }>,
  t: TicketRow,
  checked: boolean,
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
      ticketsTotal: 0,
      ticketsCheckedIn: 0,
      ticketsNotCheckedIn: 0,
      peopleTotal: 0,
      peopleCheckedIn: 0,
      peopleNotCheckedIn: 0,
    };
    map.set(sid, row);
  }
  row.ticketsTotal += 1;
  row.peopleTotal += t.admissionCount;
  if (checked) {
    row.ticketsCheckedIn += 1;
    row.peopleCheckedIn += t.admissionCount;
  } else {
    row.ticketsNotCheckedIn += 1;
    row.peopleNotCheckedIn += t.admissionCount;
  }
}

export async function queryCheckInStats(params: {
  /** Один день. Используется, если не заданы fromYmd/toYmd. */
  dateYmd?: string | null;
  fromYmd?: string | null;
  toYmd?: string | null;
  slotId?: string | null;
  slotKind?: string | null;
  status?: CheckInStatsStatus;
  /** Весь период: без ограничения по дате сеанса (диапазон и лимит 366 дней не применяются). */
  allTime?: boolean;
}): Promise<CheckInStatsResult | { error: "INVALID_DATE" | "RANGE_TOO_LONG" }> {
  const tz = getExhibitionTimezone();
  const allTime = Boolean(params.allTime);
  const fromYmd = params.fromYmd?.trim() || params.dateYmd?.trim() || "";
  const toYmd = params.toYmd?.trim() || fromYmd;
  const range = allTime ? null : fromYmd ? wallDaysUtcRange(fromYmd, toYmd, tz) : null;
  if (!allTime && !range) return { error: "INVALID_DATE" };
  if (range && range.dayCount > STATS_RANGE_MAX_DAYS) return { error: "RANGE_TOO_LONG" };

  const status: CheckInStatsStatus = params.status ?? "all";
  const slotId = params.slotId?.trim() || null;
  const slotKind = params.slotKind?.trim() || null;
  const baseWhere = paidActiveTicketsWhereForDay(range, slotId, slotKind);

  const tickets = await prisma.ticket.findMany({
    where: baseWhere,
    select: {
      usedAt: true,
      admissionCount: true,
      order: {
        select: {
          slotId: true,
          slot: { select: { title: true, startsAt: true } },
        },
      },
    },
  });

  let ticketsTotal = 0;
  let ticketsCheckedIn = 0;
  let peopleTotal = 0;
  let peopleCheckedIn = 0;
  const slotMap = new Map<string, CheckInStatsBySlot & { startsAt: Date }>();

  for (const t of tickets) {
    if (!t.order) continue;
    const checked = t.usedAt != null;
    ticketsTotal += 1;
    peopleTotal += t.admissionCount;
    if (checked) {
      ticketsCheckedIn += 1;
      peopleCheckedIn += t.admissionCount;
    }
    if (!slotId) accumulateSlot(slotMap, { ...t, order: t.order }, checked);
  }

  const ticketsNotCheckedIn = ticketsTotal - ticketsCheckedIn;
  const peopleNotCheckedIn = peopleTotal - peopleCheckedIn;

  let countTickets = ticketsTotal;
  let countPeople = peopleTotal;
  if (status === "checked_in") {
    countTickets = ticketsCheckedIn;
    countPeople = peopleCheckedIn;
  } else if (status === "not_checked_in") {
    countTickets = ticketsNotCheckedIn;
    countPeople = peopleNotCheckedIn;
  }

  const bySlot = [...slotMap.values()]
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .map((row) => ({
      slotId: row.slotId,
      title: row.title,
      dateKey: dateKeyInTz(row.startsAt, tz),
      timeKey: timeKeyInTz(row.startsAt, tz),
      ticketsTotal: row.ticketsTotal,
      ticketsCheckedIn: row.ticketsCheckedIn,
      ticketsNotCheckedIn: row.ticketsNotCheckedIn,
      peopleTotal: row.peopleTotal,
      peopleCheckedIn: row.peopleCheckedIn,
      peopleNotCheckedIn: row.peopleNotCheckedIn,
    }));

  return {
    timezone: tz,
    date: range?.from ?? bySlot[0]?.dateKey ?? "",
    dateFrom: range?.from ?? bySlot[0]?.dateKey ?? "",
    dateTo: range?.to ?? bySlot[bySlot.length - 1]?.dateKey ?? "",
    slotId,
    slotKind,
    status,
    ticketsTotal,
    ticketsCheckedIn,
    ticketsNotCheckedIn,
    peopleTotal,
    peopleCheckedIn,
    peopleNotCheckedIn,
    countTickets,
    countPeople,
    bySlot,
  };
}

/** dateKey слота в TZ выставки (для сверки с UI). */
export function slotDateKeyInExhibitionTz(startsAt: Date): string {
  return dateKeyInTz(startsAt, getExhibitionTimezone());
}
