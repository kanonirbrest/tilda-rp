import { prisma } from "@/lib/prisma";
import { extraOccupancyForSlot } from "@/lib/slot-external-occupancy";
import { seatsHeldForSlot } from "@/lib/slot-order-line-stats";

/** Занято на слоте: PENDING + PAID плюс таблица и Ticketpro (как при проверке вместимости). */
export async function reservedSeatsForSlot(slotId: string): Promise<number> {
  const slot = await prisma.slot.findUnique({
    where: { id: slotId },
    select: { id: true, kind: true, startsAt: true, ticketproEventId: true },
  });
  const held = await seatsHeldForSlot(prisma, slotId);
  const extra = slot ? await extraOccupancyForSlot(slot) : 0;
  return held + extra;
}
