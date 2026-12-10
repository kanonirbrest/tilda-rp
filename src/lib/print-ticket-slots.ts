import { prisma } from "@/lib/prisma";
import {
  dateKeyInTz,
  getExhibitionTimezone,
  isWallCalendarDayBeforeToday,
  isWallSessionTimeBeforeNow,
  timeKeyInTz,
  wallDayUtcRange,
} from "@/lib/exhibition-time";
import { DOM_ROZHDESTVA_SLOT_KIND } from "@/lib/slot-kind";
import { slotOrderLineStatsMap } from "@/lib/slot-order-line-stats";
import { extraOccupancyForSlots } from "@/lib/slot-external-occupancy";

/** Календарь и времена для регистрации печатного билета. Онлайн-продажу не трогает. */
export async function listPrintRegistrationDays(): Promise<{
  timezone: string;
  days: Record<string, { bookable: boolean; hover: string }>;
}> {
  const tz = getExhibitionTimezone();
  const now = new Date();
  const slots = await prisma.slot.findMany({
    where: {
      active: true,
      kind: DOM_ROZHDESTVA_SLOT_KIND,
      giftOpenDate: false,
      registrationOpen: true,
    },
    orderBy: { startsAt: "asc" },
    select: { id: true, capacity: true, startsAt: true, ticketproEventId: true },
  });
  const [stats, extraReserved] = await Promise.all([
    slotOrderLineStatsMap(slots.map((s) => s.id)),
    extraOccupancyForSlots(slots, tz, "cached"),
  ]);
  const days: Record<string, { bookable: boolean; hover: string }> = {};

  for (const s of slots) {
    const dk = dateKeyInTz(s.startsAt, tz);
    if (isWallCalendarDayBeforeToday(dk, tz, now)) continue;
    if (isWallSessionTimeBeforeNow(dk, timeKeyInTz(s.startsAt, tz), tz, now)) continue;
    const st = stats.get(s.id)!;
    const reserved = st.soldPaid + st.pendingReserved + (extraReserved.get(s.id) ?? 0);
    const bookable = s.capacity == null || s.capacity - reserved > 0;
    const prev = days[dk];
    if (!prev) {
      days[dk] = { bookable, hover: bookable ? "" : "На этот день билетов нет" };
    } else if (bookable) {
      prev.bookable = true;
      prev.hover = "";
    }
  }
  return { timezone: tz, days };
}

export async function listPrintRegistrationTimes(date: string): Promise<{
  timezone: string;
  date: string;
  times: string[];
  soldOutTimes?: string[];
}> {
  const tz = getExhibitionTimezone();
  if (isWallCalendarDayBeforeToday(date, tz)) {
    return { timezone: tz, date, times: [] };
  }
  const range = wallDayUtcRange(date, tz);
  if (!range) return { timezone: tz, date, times: [] };

  const slots = await prisma.slot.findMany({
    where: {
      active: true,
      kind: DOM_ROZHDESTVA_SLOT_KIND,
      giftOpenDate: false,
      registrationOpen: true,
      startsAt: { gte: range.start, lte: range.end },
    },
    orderBy: { startsAt: "asc" },
    select: { id: true, capacity: true, startsAt: true, ticketproEventId: true },
  });
  const [stats, extraReserved] = await Promise.all([
    slotOrderLineStatsMap(slots.map((s) => s.id)),
    extraOccupancyForSlots(slots, tz, "fetch"),
  ]);
  const times: string[] = [];
  const seen = new Set<string>();
  const soldOutSet = new Set<string>();
  for (const s of slots) {
    const tk = timeKeyInTz(s.startsAt, tz);
    if (isWallSessionTimeBeforeNow(date, tk, tz)) continue;
    const st = stats.get(s.id)!;
    const reserved = st.soldPaid + st.pendingReserved + (extraReserved.get(s.id) ?? 0);
    if (s.capacity != null && s.capacity - reserved <= 0) {
      if (!seen.has(tk)) soldOutSet.add(tk);
      continue;
    }
    soldOutSet.delete(tk);
    if (seen.has(tk)) continue;
    seen.add(tk);
    times.push(tk);
  }
  const soldOutTimes = [...soldOutSet].sort();
  return soldOutTimes.length > 0
    ? { timezone: tz, date, times, soldOutTimes }
    : { timezone: tz, date, times };
}
