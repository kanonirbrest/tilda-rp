import type { ConcertSeat } from "@/lib/concert-seat";
import type { HallEvent, HallSector } from "@/lib/hall/events";

/** Ряды слева направо, как на схеме: сцена справа. */
export const HALL_ALL_ROWS = [
  20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1,
] as const;
const HALL_SECTORS: HallSector[] = ["A", "B"];

export function hallRowSeatCount(row: number): number {
  return row >= 17 ? 4 : 10;
}

export function buildHallSeatMap(
  event: HallEvent,
  overrides?: Record<string, boolean> | null,
): ConcertSeat[] {
  const seats: ConcertSeat[] = [];
  for (const sector of HALL_SECTORS) {
    for (let row = 1; row <= HALL_ALL_ROWS.length; row++) {
      const priceCents = event.rowPriceCents(sector, row);
      const defaultOnSale = priceCents != null && event.isDefaultOnSale(sector, row);
      for (let seat = 1; seat <= hallRowSeatCount(row); seat++) {
        const key = `${sector}:${row}:${seat}`;
        const override = overrides?.[key];
        const selectable =
          priceCents != null && (override === undefined ? defaultOnSale : override);
        const availability = selectable
          ? "sale"
          : defaultOnSale
            ? "reserved"
            : "ticketpro";
        seats.push({
          key,
          sector,
          row,
          seat,
          priceCents: priceCents ?? 0,
          selectable,
          availability,
          label: `Сектор ${sector}, ряд ${row}, место ${seat}`,
        });
      }
    }
  }
  return seats;
}
