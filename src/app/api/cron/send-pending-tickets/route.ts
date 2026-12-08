import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sendOrderTicketsEmail } from "@/lib/send-order-tickets";

/**
 * Досылает письма с билетами для оплаченных заказов, у которых `ticketsEmailedAt == null`.
 * Вызывается по расписанию (Render Cron Job или внешний cron каждые 5 минут).
 * Авторизация: `Authorization: Bearer <CRON_SECRET>` или `x-cron-secret: <CRON_SECRET>`
 * (если `CRON_SECRET` не задан, используется `ADMIN_API_SECRET`).
 */
const BATCH_LIMIT = 5;
const MIN_AGE_MS = 2 * 60_000; // 2 минуты — даём завершиться `after()` из вебхука
const MAX_AGE_MS = 48 * 60 * 60_000; // 48 часов — не трогаем старые заказы до миграции

function isAuthorized(req: Request): { ok: true } | { ok: false; status: number; message: string } {
  const secret = process.env.CRON_SECRET?.trim() || process.env.ADMIN_API_SECRET?.trim();
  if (!secret) {
    return { ok: false, status: 503, message: "CRON_SECRET is not configured" };
  }
  const authHeader = req.headers.get("authorization") ?? "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const headerSecret = req.headers.get("x-cron-secret")?.trim() ?? "";
  if (bearer === secret || headerSecret === secret) {
    return { ok: true };
  }
  return { ok: false, status: 401, message: "Unauthorized" };
}

async function handleCron(req: Request) {
  const auth = isAuthorized(req);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.message }, { status: auth.status });
  }

  const now = Date.now();
  const minPaidAt = new Date(now - MAX_AGE_MS);
  const maxPaidAt = new Date(now - MIN_AGE_MS);

  const pendingOrders = await prisma.order.findMany({
    where: {
      status: "PAID",
      ticketsEmailedAt: null,
      refundedAt: null,
      complimentary: false,
      paidAt: {
        gte: minPaidAt,
        lte: maxPaidAt,
      },
    },
    include: {
      customer: { select: { email: true } },
    },
    orderBy: { paidAt: "asc" },
    take: BATCH_LIMIT,
  });

  let sent = 0;
  let skipped = 0;
  const errors: Array<{ orderId: string; message: string }> = [];

  for (const order of pendingOrders) {
    try {
      const res = await sendOrderTicketsEmail(order.id, order.customer.email);
      if (res.sent) {
        sent++;
      } else {
        skipped++;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[cron/send-pending-tickets] failed", { orderId: order.id, message });
      errors.push({ orderId: order.id, message });
    }
  }

  return NextResponse.json({
    ok: true,
    checked: pendingOrders.length,
    sent,
    skipped,
    failed: errors.length,
    errors,
  });
}

export async function GET(req: Request) {
  return handleCron(req);
}

export async function POST(req: Request) {
  return handleCron(req);
}
