import { prisma } from "@/lib/prisma";
import { adminCorsHeaders, jsonWithCors, requireAdmin } from "@/lib/admin-api";
import { sendCrmWebhook } from "@/lib/crm";
import { formatMinorUnits } from "@/lib/money";

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: adminCorsHeaders(req) });
}

export async function POST(req: Request, ctx: { params: Promise<{ orderId: string }> }) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  const { orderId } = await ctx.params;
  let body: { ticketId?: unknown; all?: unknown } = {};
  try {
    const j = await req.json();
    if (j && typeof j === "object") body = j as typeof body;
  } catch {
    /* пустое тело */
  }

  const markAll = body.all === true;
  const ticketId = typeof body.ticketId === "string" ? body.ticketId.trim() : "";
  if (!markAll && !ticketId) {
    return jsonWithCors(
      req,
      { error: "VALIDATION", message: "Укажите ticketId или all: true." },
      { status: 400 },
    );
  }

  const now = new Date();

  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        customer: true,
        slot: true,
        tickets: { orderBy: { createdAt: "asc" } },
      },
    });

    if (!order) {
      return { type: "NOT_FOUND" as const };
    }
    if (order.status !== "PAID") {
      return { type: "INVALID_STATUS" as const };
    }

    if (markAll) {
      const toMark = order.tickets.filter((t) => !t.refundedAt && !t.usedAt);
      if (toMark.length === 0) {
        return { type: "ALREADY" as const };
      }
      await tx.ticket.updateMany({
        where: { id: { in: toMark.map((t) => t.id) }, usedAt: null, refundedAt: null },
        data: { usedAt: now },
      });
      return { type: "OK" as const, order, marked: toMark };
    }

    const ticket = order.tickets.find((t) => t.id === ticketId);
    if (!ticket) {
      return { type: "TICKET_NOT_IN_ORDER" as const };
    }
    if (ticket.refundedAt) {
      return { type: "REFUNDED" as const };
    }
    if (ticket.usedAt) {
      return { type: "ALREADY" as const };
    }

    await tx.ticket.update({
      where: { id: ticket.id },
      data: { usedAt: now },
    });

    return { type: "OK" as const, order, marked: [ticket] };
  });

  if (result.type === "NOT_FOUND") {
    return jsonWithCors(req, { error: "NOT_FOUND", message: "Заказ не найден." }, { status: 404 });
  }
  if (result.type === "INVALID_STATUS") {
    return jsonWithCors(
      req,
      { error: "INVALID_STATUS", message: "Отметка прохода доступна только для оплаченного заказа (PAID)." },
      { status: 400 },
    );
  }
  if (result.type === "TICKET_NOT_IN_ORDER") {
    return jsonWithCors(
      req,
      { error: "TICKET_NOT_IN_ORDER", message: "Билет не принадлежит этому заказу." },
      { status: 400 },
    );
  }
  if (result.type === "REFUNDED") {
    return jsonWithCors(
      req,
      { error: "REFUNDED", message: "Этот билет уже возвращён." },
      { status: 400 },
    );
  }
  if (result.type === "ALREADY") {
    return jsonWithCors(req, { ok: true, already: true, markedCount: 0 });
  }

  const { order, marked } = result;
  for (const t of marked) {
    try {
      await sendCrmWebhook({
        event: "ticket_used",
        customerName: order.customer.name,
        email: order.customer.email,
        phone: order.customer.phone,
        amountCents: order.amountCents,
        amountDisplay: formatMinorUnits(order.amountCents, order.currency),
        currency: order.currency,
        orderId: order.id,
        ticketToken: t.publicToken,
        slotTitle: order.slot.title,
        slotStartsAt: order.slot.startsAt.toISOString(),
        usedAt: now.toISOString(),
        admissionCount: t.admissionCount,
      });
    } catch (e) {
      console.error("CRM ticket_used (admin)", e);
    }
  }

  return jsonWithCors(req, { ok: true, markedCount: marked.length });
}
