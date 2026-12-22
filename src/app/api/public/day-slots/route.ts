import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { expireStalePendingOrders } from "@/lib/expire-pending-orders";
import {
  getExhibitionTimezone,
  isWallCalendarDayBeforeToday,
  isWallSessionTimeBeforeNow,
  timeKeyInTz,
  wallDayUtcRange,
} from "@/lib/exhibition-time";
import { jsonPublicApiError } from "@/lib/public-api-error";
import { jsonPublicReadResponse, publicReadCorsHeaders } from "@/lib/public-orders-cors";
import {
  formatEventSessionRangeForUi,
  parseEventSessionTimeRangeFromTitle,
} from "@/lib/event-session-title";
import { ensureDomRozhdestvaSlots } from "@/lib/dom-rozhdestva/ensure-slots";
import { ensureGatsbySlot } from "@/lib/gatsby/ensure-slot";
import {
  DOM_ROZHDESTVA_SALES_CLOSED_HINT,
  isDomRozhdestvaSaleOpen,
} from "@/lib/dom-rozhdestva/schedule";
import { DOM_ROZHDESTVA_SLOT_KIND, GATSBY_DOM_ROZHDESTVA_SLOT_KIND, isEventSessionSlotKind, normalizeSlotKind } from "@/lib/slot-kind";
import { slotOrderLineStatsMap } from "@/lib/slot-order-line-stats";
import { extraOccupancyForSlots } from "@/lib/slot-external-occupancy";

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: publicReadCorsHeaders(req) });
}

/**
 * Список времён (HH:MM в часовом поясе выставки), на которые есть хотя бы один
 * активный слот с оставшимися местами (или без лимита мест).
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const date = searchParams.get("date")?.trim() ?? "";
  const slotKind = normalizeSlotKind(searchParams.get("kind"));
  const hidePastTimes =
    searchParams.get("hidePastTimes") === "1" ||
    searchParams.get("hidePastTimes")?.toLowerCase() === "true";
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return jsonPublicReadResponse(
      req,
      { error: "DATE_REQUIRED", hint: "Укажите date в формате YYYY-MM-DD" },
      400,
    );
  }

  try {
    await expireStalePendingOrders();
    const tz = getExhibitionTimezone();
    if (slotKind === GATSBY_DOM_ROZHDESTVA_SLOT_KIND) {
      await ensureGatsbySlot();
    }
    if (slotKind === DOM_ROZHDESTVA_SLOT_KIND) {
      await ensureDomRozhdestvaSlots();
      if (!isDomRozhdestvaSaleOpen(new Date(), tz)) {
        return jsonPublicReadResponse(
          req,
          {
            timezone: tz,
            date,
            kind: slotKind,
            times: [],
            hint: DOM_ROZHDESTVA_SALES_CLOSED_HINT,
          },
          200,
        );
      }
    }
    const range = wallDayUtcRange(date, tz);
    if (!range) {
      return jsonPublicReadResponse(req, { error: "DATE_INVALID", hint: "Некорректная дата" }, 400);
    }

    if (hidePastTimes && isWallCalendarDayBeforeToday(date, tz)) {
      return jsonPublicReadResponse(req, { timezone: tz, date, kind: slotKind, times: [] }, 200);
    }

    const slots = await prisma.slot.findMany({
    where: {
      active: true,
      salesOpen: true,
      kind: slotKind,
      giftOpenDate: false,
      startsAt: { gte: range.start, lte: range.end },
    },
    orderBy: { startsAt: "asc" },
    select: { id: true, capacity: true, startsAt: true, title: true, ticketproEventId: true },
  });

  const [stats, extraReserved] = await Promise.all([
    slotOrderLineStatsMap(slots.map((s) => s.id)),
    slotKind === DOM_ROZHDESTVA_SLOT_KIND
      ? extraOccupancyForSlots(slots, tz, "fetch")
      : Promise.resolve(new Map<string, number>()),
  ]);
  const seen = new Set<string>();
  const times: string[] = [];
  /** Остаток мест на сеанс (только у сеансов с лимитом): HH:MM → сколько ещё можно продать. */
  const remainingByTime: Record<string, number> = {};
  const soldOutSet = new Set<string>();
  /** Для сеансов-мероприятий: HH:MM начала → подпись диапазона из title слота («22:00 - 03:00»). */
  const sessionLabels: Record<string, string> = {};

  for (const s of slots) {
    const tk = timeKeyInTz(s.startsAt, tz);
    if (hidePastTimes && isWallSessionTimeBeforeNow(date, tk, tz)) continue;

    const st = stats.get(s.id)!;
    const reserved = st.soldPaid + st.pendingReserved + (extraReserved.get(s.id) ?? 0);
    const bookable = s.capacity == null || s.capacity - reserved > 0;
    if (!bookable) {
      if (!seen.has(tk)) soldOutSet.add(tk);
      continue;
    }

    soldOutSet.delete(tk);
    if (seen.has(tk)) continue;
    seen.add(tk);
    times.push(tk);
    if (s.capacity != null) {
      remainingByTime[tk] = Math.max(0, s.capacity - reserved);
    }

    if (isEventSessionSlotKind(slotKind)) {
      const parsed = parseEventSessionTimeRangeFromTitle(s.title, slotKind);
      if (parsed) sessionLabels[tk] = formatEventSessionRangeForUi(parsed);
    }
  }

  const soldOutTimes = [...soldOutSet].sort();
  const payload: {
    timezone: string;
    date: string;
    kind: string;
    times: string[];
    soldOutTimes?: string[];
    remainingByTime?: Record<string, number>;
    sessionLabels?: Record<string, string>;
  } = { timezone: tz, date, kind: slotKind, times };
  if (soldOutTimes.length > 0) {
    payload.soldOutTimes = soldOutTimes;
  }
  if (Object.keys(remainingByTime).length > 0) {
    payload.remainingByTime = remainingByTime;
  }
  if (isEventSessionSlotKind(slotKind) && Object.keys(sessionLabels).length > 0) {
    payload.sessionLabels = sessionLabels;
  }

    return jsonPublicReadResponse(req, payload, 200);
  } catch (err) {
    return jsonPublicApiError(req, err);
  }
}
