import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { expireStalePendingOrders } from "@/lib/expire-pending-orders";
import {
  dateKeyInTz,
  getExhibitionTimezone,
  isWallCalendarDayBeforeToday,
  isWallSessionTimeBeforeNow,
  timeKeyInTz,
} from "@/lib/exhibition-time";
import { jsonPublicApiError } from "@/lib/public-api-error";
import { jsonPublicReadResponse, publicReadCorsHeaders } from "@/lib/public-orders-cors";
import { ensureDomRozhdestvaSlots } from "@/lib/dom-rozhdestva/ensure-slots";
import { ensureGatsbySlot } from "@/lib/gatsby/ensure-slot";
import {
  DOM_ROZHDESTVA_SALES_CLOSED_HINT,
  isDomRozhdestvaSaleOpen,
} from "@/lib/dom-rozhdestva/schedule";
import { DOM_ROZHDESTVA_SLOT_KIND, GATSBY_DOM_ROZHDESTVA_SLOT_KIND, normalizeSlotKind } from "@/lib/slot-kind";
import { slotOrderLineStatsMap } from "@/lib/slot-order-line-stats";
import { extraOccupancyForSlots } from "@/lib/slot-external-occupancy";

type DayAgg = {
  bookable: boolean;
  /** ISO UTC — начало последнего по времени сеанса в этот календарный день */
  lastSlotStartsAt: Date | null;
};

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: publicReadCorsHeaders(req) });
}

/** Сводка по календарным дням: доступность и текст подсказки только если билетов на день нет. */
export async function GET(req: Request) {
  try {
    await expireStalePendingOrders();
    const { searchParams } = new URL(req.url);
    const slotKind = normalizeSlotKind(searchParams.get("kind"));
    const hidePastTimes =
      searchParams.get("hidePastTimes") === "1" ||
      searchParams.get("hidePastTimes")?.toLowerCase() === "true";
    const now = new Date();
    const tz = getExhibitionTimezone();

    if (slotKind === GATSBY_DOM_ROZHDESTVA_SLOT_KIND) {
      await ensureGatsbySlot();
    }
    if (slotKind === DOM_ROZHDESTVA_SLOT_KIND) {
      await ensureDomRozhdestvaSlots();
      if (!isDomRozhdestvaSaleOpen(now, tz)) {
        return jsonPublicReadResponse(
          req,
          { timezone: tz, kind: slotKind, days: {}, hint: DOM_ROZHDESTVA_SALES_CLOSED_HINT },
          200,
        );
      }
    }

    const slots = await prisma.slot.findMany({
      where: { active: true, salesOpen: true, kind: slotKind, giftOpenDate: false },
      orderBy: { startsAt: "asc" },
      select: { id: true, capacity: true, startsAt: true, ticketproEventId: true },
    });

    const [stats, extraReserved] = await Promise.all([
      slotOrderLineStatsMap(slots.map((s) => s.id)),
      slotKind === DOM_ROZHDESTVA_SLOT_KIND
        ? extraOccupancyForSlots(slots, tz, "cached")
        : Promise.resolve(new Map<string, number>()),
    ]);

    const byDay = new Map<string, DayAgg>();

    function ensure(dk: string): DayAgg {
      let a = byDay.get(dk);
      if (!a) {
        a = { bookable: false, lastSlotStartsAt: null };
        byDay.set(dk, a);
      }
      return a;
    }

    for (const s of slots) {
      const dk = dateKeyInTz(s.startsAt, tz);
      if (hidePastTimes) {
        if (isWallCalendarDayBeforeToday(dk, tz, now)) continue;
        if (isWallSessionTimeBeforeNow(dk, timeKeyInTz(s.startsAt, tz), tz, now)) continue;
      }
      const st = stats.get(s.id)!;
      const reserved = st.soldPaid + st.pendingReserved + (extraReserved.get(s.id) ?? 0);
      const agg = ensure(dk);
      if (!agg.lastSlotStartsAt || s.startsAt > agg.lastSlotStartsAt) {
        agg.lastSlotStartsAt = s.startsAt;
      }

      if (s.capacity == null) {
        agg.bookable = true;
      } else if (s.capacity - reserved > 0) {
        agg.bookable = true;
      }
    }

    const days: Record<string, { bookable: boolean; hover: string; lastSlotStartsAt?: string }> =
      {};

    for (const [date, agg] of byDay) {
      const hover = agg.bookable ? "" : "На этот день билетов нет";
      days[date] = {
        bookable: agg.bookable,
        hover,
        ...(agg.lastSlotStartsAt ? { lastSlotStartsAt: agg.lastSlotStartsAt.toISOString() } : {}),
      };
    }

    return jsonPublicReadResponse(req, { timezone: tz, kind: slotKind, days }, 200);
  } catch (err) {
    return jsonPublicApiError(req, err);
  }
}
