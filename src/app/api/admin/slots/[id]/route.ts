import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { adminCorsHeaders, jsonWithCors, requireAdmin } from "@/lib/admin-api";
import { reservedSeatsForSlot } from "@/lib/slot-reserved";
import { parseOptionalSlotKind, SLOT_KIND_OPTIONS } from "@/lib/slot-kind";

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: adminCorsHeaders(req) });
}

const patchBody = z
  .object({
    kind: z.string().trim().max(64).optional(),
    title: z.string().min(1).max(500).optional(),
    startsAt: z.string().datetime({ offset: true }).optional(),
    capacity: z.number().int().positive().nullable().optional(),
    priceCents: z.number().int().nonnegative().optional(),
    priceAdultCents: z.number().int().nonnegative().nullable().optional(),
    priceChildCents: z.number().int().nonnegative().nullable().optional(),
    priceConcessionCents: z.number().int().nonnegative().nullable().optional(),
    currency: z.string().min(1).max(8).optional(),
    active: z.boolean().optional(),
    registrationOpen: z.boolean().optional(),
    salesOpen: z.boolean().optional(),
    ticketproEventId: z.string().trim().max(64).nullable().optional(),
  })
  .refine((o) => Object.values(o).some((v) => v !== undefined), {
    message: "Нужно хотя бы одно поле",
  });

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  const { id } = await ctx.params;
  let body: z.infer<typeof patchBody>;
  try {
    body = patchBody.parse(await req.json());
  } catch (e) {
    return jsonWithCors(req, { error: "BAD_REQUEST", message: String(e) }, { status: 400 });
  }

  const data: Prisma.SlotUpdateInput = {};
  if (body.kind !== undefined) {
    const parsedKind = parseOptionalSlotKind(body.kind);
    if (!parsedKind) {
      return jsonWithCors(
        req,
        {
          error: "BAD_REQUEST",
          message: `kind должен быть одним из: ${SLOT_KIND_OPTIONS.join(", ")}`,
        },
        { status: 400 },
      );
    }
    data.kind = parsedKind;
  }
  if (body.title !== undefined) data.title = body.title.trim();
  if (body.startsAt !== undefined) data.startsAt = new Date(body.startsAt);
  if (body.capacity !== undefined) data.capacity = body.capacity;
  if (body.priceCents !== undefined) data.priceCents = body.priceCents;
  if (body.priceAdultCents !== undefined) data.priceAdultCents = body.priceAdultCents;
  if (body.priceChildCents !== undefined) data.priceChildCents = body.priceChildCents;
  if (body.priceConcessionCents !== undefined) data.priceConcessionCents = body.priceConcessionCents;
  if (body.currency !== undefined) data.currency = body.currency;
  if (body.active !== undefined) data.active = body.active;
  if (body.registrationOpen !== undefined) data.registrationOpen = body.registrationOpen;
  if (body.salesOpen !== undefined) data.salesOpen = body.salesOpen;
  if (body.ticketproEventId !== undefined) data.ticketproEventId = body.ticketproEventId || null;

  if (body.capacity !== undefined && body.capacity !== null) {
    const reserved = await reservedSeatsForSlot(id);
    if (body.capacity < reserved) {
      return jsonWithCors(
        req,
        {
          error: "CAPACITY_BELOW_RESERVED",
          message: `Сейчас занято мест (оплачено + в ожидании): ${reserved}. Лимит не может быть меньше — увеличьте число или отмените заказы.`,
        },
        { status: 400 },
      );
    }
  }

  try {
    await prisma.slot.update({
      where: { id },
      data,
    });
  } catch {
    return jsonWithCors(req, { error: "NOT_FOUND" }, { status: 404 });
  }

  return jsonWithCors(req, { ok: true });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  const { id } = await ctx.params;
  const ordersCount = await prisma.order.count({ where: { slotId: id } });
  if (ordersCount > 0) {
    return jsonWithCors(
      req,
      {
        error: "HAS_ORDERS",
        message: `Нельзя удалить сеанс: к нему привязано заказов: ${ordersCount}. Снимите брони или деактивируйте слот.`,
      },
      { status: 409 },
    );
  }

  try {
    await prisma.slot.delete({ where: { id } });
  } catch {
    return jsonWithCors(req, { error: "NOT_FOUND", message: "Сеанс не найден" }, { status: 404 });
  }

  return jsonWithCors(req, { ok: true });
}
