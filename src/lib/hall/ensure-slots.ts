import { Prisma, type Slot } from "@prisma/client";
import { buildConcertSeats } from "@/lib/concert-seats";
import {
  dateKeyInTz,
  getExhibitionTimezone,
  timeKeyInTz,
  wallDateAndTimeToUtc,
} from "@/lib/exhibition-time";
import { HALL_EVENTS, type HallEvent } from "@/lib/hall/events";
import { buildHallSeatMap } from "@/lib/hall/seat-map";
import { prisma } from "@/lib/prisma";
import { findVivaldiOccupiedSeatKeys } from "@/lib/vivaldi/ensure-slots";

const maxPriceCents = (event: HallEvent) =>
  Math.max(...buildHallSeatMap(event).map((seat) => seat.priceCents));

/** Слот мероприятия. Выключенный в админке слот не пересоздаётся: продажа остаётся закрытой. */
async function ensureHallSlot(event: HallEvent): Promise<Slot | null> {
  const startsAt = wallDateAndTimeToUtc(event.date, event.time, getExhibitionTimezone());
  if (!startsAt) return null;
  const where = { kind: event.kind, startsAt };
  const orderBy = { createdAt: "asc" } as const;

  const existing = await prisma.slot.findFirst({ where, orderBy });
  if (existing) return existing.active ? existing : null;

  // Два первых посетителя одновременно не должны создать два слота с одними и теми же местами.
  const slot = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`hall-slot#${event.kind}`}))`,
    );
    return (
      (await tx.slot.findFirst({ where, orderBy })) ??
      (await tx.slot.create({
        data: {
          ...where,
          title: event.title,
          priceCents: maxPriceCents(event),
          capacity: buildHallSeatMap(event).filter((seat) => seat.selectable).length,
          currency: "BYN",
          active: true,
        },
      }))
    );
  });
  return slot.active ? slot : null;
}

export async function ensureHallSlots(): Promise<void> {
  for (const event of HALL_EVENTS) await ensureHallSlot(event);
}

export async function getHallSessionPublic(event: HallEvent) {
  const timezone = getExhibitionTimezone();
  const slot = await ensureHallSlot(event);
  if (!slot) return { timezone, session: null };

  const occupied = new Set(await findVivaldiOccupiedSeatKeys(slot.id));
  const freeSeats = buildConcertSeats(slot).filter(
    (seat) => seat.selectable && !occupied.has(seat.key),
  ).length;
  return {
    timezone,
    session: {
      slotId: slot.id,
      date: dateKeyInTz(slot.startsAt, timezone),
      time: timeKeyInTz(slot.startsAt, timezone),
      title: slot.title,
      freeSeats,
      bookable: freeSeats > 0 && slot.startsAt >= new Date(),
    },
  };
}
