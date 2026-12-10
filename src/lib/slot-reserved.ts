import { prisma } from "@/lib/prisma";
import { extraOccupancyForSlot } from "@/lib/slot-external-occupancy";

/** Занято на слоте: PENDING + PAID плюс таблица и Ticketpro (как при проверке вместимости). */
export async function reservedSeatsForSlot(slotId: string): Promise<number> {
  const slot = await prisma.slot.findUnique({
    where: { id: slotId },
    select: { id: true, kind: true, startsAt: true, ticketproEventId: true },
  });
  const agg = await prisma.orderLine.aggregate({
    where: {
      order: {
        slotId,
        status: { in: ["PAID", "PENDING"] },
      },
    },
    _sum: { quantity: true },
  });
  const extra = slot ? await extraOccupancyForSlot(slot) : 0;
  return (agg._sum.quantity ?? 0) + extra;
}
