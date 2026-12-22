import type { Slot } from "@prisma/client";
import type { ConcertSeat } from "@/lib/concert-seat";
import { hallEventByKind } from "@/lib/hall/events";
import { buildHallSeatMap } from "@/lib/hall/seat-map";
import { VIVALDI_CONCERT_SLOT_KIND } from "@/lib/slot-kind";
import { vivaldiDateForStartsAt } from "@/lib/vivaldi/schedule";
import { buildVivaldiSeatMapWithOverrides } from "@/lib/vivaldi/seat-map";
import { parseVivaldiSeatSaleOverrides } from "@/lib/vivaldi/seat-sale-overrides";

export function isConcertSlotKind(kind: string): boolean {
  return kind === VIVALDI_CONCERT_SLOT_KIND || hallEventByKind(kind) != null;
}

/** Схема концерта с ручными открытиями и закрытиями мест. */
export function buildConcertSeats(
  slot: Pick<Slot, "kind" | "startsAt" | "seatSaleOverrides">,
  overrides: Record<string, boolean> = parseVivaldiSeatSaleOverrides(slot.seatSaleOverrides),
): ConcertSeat[] {
  const event = hallEventByKind(slot.kind);
  if (event) return buildHallSeatMap(event, overrides);
  if (slot.kind === VIVALDI_CONCERT_SLOT_KIND) {
    return buildVivaldiSeatMapWithOverrides(vivaldiDateForStartsAt(slot.startsAt), overrides);
  }
  return [];
}
