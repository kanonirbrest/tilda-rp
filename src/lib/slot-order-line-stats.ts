import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Места на слоте, занятые для продажи и лимитов: строки заказов PAID+PENDING минус билеты,
 * возвращённые частично (заказ остаётся PAID). Полный возврат переводит заказ в REFUNDED,
 * такие строки уже не попадают в выборку, поэтому дополнительно не вычитаются.
 */
export async function seatsHeldForSlot(db: Db, slotId: string): Promise<number> {
  const lines = await db.orderLine.aggregate({
    where: { order: { slotId, status: { in: ["PAID", "PENDING"] } } },
    _sum: { quantity: true },
  });
  const partlyRefunded = await db.ticket.count({
    where: { refundedAt: { not: null }, order: { slotId, status: "PAID" } },
  });
  return Math.max(0, (lines._sum.quantity ?? 0) - partlyRefunded);
}

/** Количество оплаченных и ожидающих билетов по слотам (по строкам заказа, минус частичные возвраты). */
export async function slotOrderLineStatsMap(
  slotIds: string[],
): Promise<Map<string, { soldPaid: number; pendingReserved: number }>> {
  const map = new Map<string, { soldPaid: number; pendingReserved: number }>();
  for (const id of slotIds) map.set(id, { soldPaid: 0, pendingReserved: 0 });
  if (slotIds.length === 0) return map;

  const rows = await prisma.orderLine.findMany({
    where: {
      order: {
        slotId: { in: slotIds },
        status: { in: ["PAID", "PENDING"] },
      },
    },
    select: {
      quantity: true,
      order: { select: { status: true, slotId: true } },
    },
  });
  for (const row of rows) {
    const sid = row.order.slotId;
    const m = map.get(sid);
    if (!m) continue;
    if (row.order.status === "PAID") m.soldPaid += row.quantity;
    else m.pendingReserved += row.quantity;
  }

  const partlyRefunded = await prisma.ticket.findMany({
    where: {
      refundedAt: { not: null },
      order: { slotId: { in: slotIds }, status: "PAID" },
    },
    select: { order: { select: { slotId: true } } },
  });
  for (const t of partlyRefunded) {
    const sid = t.order?.slotId;
    const m = sid ? map.get(sid) : undefined;
    if (m) m.soldPaid -= 1;
  }
  for (const m of map.values()) m.soldPaid = Math.max(0, m.soldPaid);

  return map;
}
