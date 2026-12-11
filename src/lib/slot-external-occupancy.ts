import { getExhibitionTimezone } from "@/lib/exhibition-time";
import {
  getOccupancySheetCountForSlot,
  getOccupancySheetCountsForSlots,
} from "@/lib/occupancy-sheet";
import { DOM_ROZHDESTVA_SLOT_KIND } from "@/lib/slot-kind";
import {
  getTicketproSoldCountSafe,
  getTicketproSoldCountsForSlots,
} from "@/lib/ticketpro";

export type ExternalOccupancySlot = {
  id: string;
  startsAt: Date;
  ticketproEventId: string | null;
};

/**
 * Занятость вне наших заказов: Google-таблицы (безнал + группы + касса) + Ticketpro (оплаченные).
 * Как в /admin/occupancy, для лимита на витрине и в чекауте.
 */
export async function extraOccupancyForSlot(slot: {
  kind: string;
  startsAt: Date;
  ticketproEventId: string | null;
}): Promise<number> {
  if (slot.kind !== DOM_ROZHDESTVA_SLOT_KIND) return 0;
  const [sheet, ticketpro] = await Promise.all([
    getOccupancySheetCountForSlot(slot.startsAt, getExhibitionTimezone()),
    getTicketproSoldCountSafe(slot.ticketproEventId),
  ]);
  return sheet + ticketpro;
}

export async function extraOccupancyForSlots(
  slots: ExternalOccupancySlot[],
  tz: string,
  ticketpro: "fetch" | "cached" = "fetch",
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (slots.length === 0) return out;
  const [sheet, tp] = await Promise.all([
    getOccupancySheetCountsForSlots(slots, tz),
    getTicketproSoldCountsForSlots(slots, ticketpro),
  ]);
  for (const s of slots) {
    const n = (sheet.get(s.id) ?? 0) + (tp.get(s.id) ?? 0);
    if (n > 0) out.set(s.id, n);
  }
  return out;
}
