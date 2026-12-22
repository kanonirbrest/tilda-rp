import { Prisma, type Slot } from "@prisma/client";
import {
  getExhibitionTimezone,
  wallDateAndTimeToUtc,
} from "@/lib/exhibition-time";
import { GATSBY_EVENT } from "@/lib/gatsby/event";
import { prisma } from "@/lib/prisma";

/** Слот вечеринки. Выключенный в админке не пересоздаётся. */
export async function ensureGatsbySlot(): Promise<Slot | null> {
  const startsAt = wallDateAndTimeToUtc(
    GATSBY_EVENT.date,
    GATSBY_EVENT.time,
    getExhibitionTimezone(),
  );
  if (!startsAt) return null;
  const where = { kind: GATSBY_EVENT.kind, startsAt };
  const orderBy = { createdAt: "asc" } as const;

  const existing = await prisma.slot.findFirst({ where, orderBy });
  if (existing) return existing.active ? existing : null;

  const slot = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`gatsby-slot#${GATSBY_EVENT.kind}`}))`,
    );
    return (
      (await tx.slot.findFirst({ where, orderBy })) ??
      (await tx.slot.create({
        data: {
          ...where,
          title: GATSBY_EVENT.title,
          priceCents: GATSBY_EVENT.standardCents,
          priceAdultCents: GATSBY_EVENT.standardCents,
          priceConcessionCents: GATSBY_EVENT.dressCodeCents,
          capacity: GATSBY_EVENT.capacity,
          currency: "BYN",
          active: true,
        },
      }))
    );
  });
  return slot.active ? slot : null;
}
