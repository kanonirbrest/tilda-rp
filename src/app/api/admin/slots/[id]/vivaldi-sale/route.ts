import { Prisma } from "@prisma/client";
import { z } from "zod";
import { adminCorsHeaders, jsonWithCors, requireAdmin } from "@/lib/admin-api";
import { prisma } from "@/lib/prisma";
import { buildConcertSeats, isConcertSlotKind } from "@/lib/concert-seats";
import { findVivaldiOccupiedSeatKeys, vivaldiSeatSaleOverridesForSlot } from "@/lib/vivaldi/ensure-slots";
import {
  isValidVivaldiSeatKey,
  type VivaldiSeatSaleOverrides,
} from "@/lib/vivaldi/seat-sale-overrides";

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: adminCorsHeaders(req) });
}

function nextOverrides(
  baseSelectable: boolean,
  current: VivaldiSeatSaleOverrides,
  seatKey: string,
  wantOnSale: boolean,
): VivaldiSeatSaleOverrides {
  const next = { ...current };
  if (wantOnSale === baseSelectable) delete next[seatKey];
  else next[seatKey] = wantOnSale;
  return next;
}

const patchBody = z.object({
  toggles: z
    .array(
      z.object({
        seatKey: z.string().min(3).max(16),
        onSale: z.boolean(),
      }),
    )
    .min(1)
    .max(40),
});

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  const { id } = await ctx.params;
  let body: z.infer<typeof patchBody>;
  try {
    body = patchBody.parse(await req.json());
  } catch {
    return jsonWithCors(req, { error: "BAD_REQUEST", message: "Некорректный запрос" }, { status: 400 });
  }

  const slot = await prisma.slot.findUnique({ where: { id } });
  if (!slot || !isConcertSlotKind(slot.kind)) {
    return jsonWithCors(req, { error: "NOT_FOUND", message: "Сеанс не найден" }, { status: 404 });
  }

  let overrides = vivaldiSeatSaleOverridesForSlot(slot);
  const baseSeats = new Map(buildConcertSeats(slot, {}).map((seat) => [seat.key, seat]));
  const occupied = new Set(await findVivaldiOccupiedSeatKeys(slot.id));

  for (const toggle of body.toggles) {
    const key = toggle.seatKey.trim();
    if (!isValidVivaldiSeatKey(key)) {
      return jsonWithCors(req, { error: "BAD_SEAT_KEY", message: `Некорректное место: ${key}` }, { status: 400 });
    }
    const base = baseSeats.get(key);
    if (!base) {
      return jsonWithCors(req, { error: "UNKNOWN_SEAT", message: `Места нет на схеме: ${key}` }, { status: 400 });
    }
    if (!toggle.onSale && occupied.has(key)) {
      return jsonWithCors(
        req,
        { error: "SEAT_OCCUPIED", message: `${base.label} уже занято — снять с продажи нельзя` },
        { status: 409 },
      );
    }
    const draft = nextOverrides(base.selectable, overrides, key, toggle.onSale);
    const opened = buildConcertSeats(slot, draft).find((seat) => seat.key === key);
    if (toggle.onSale && !opened?.selectable) {
      return jsonWithCors(
        req,
        { error: "NO_PRICE", message: base.availability === "ticketpro" && base.priceCents === 0
            ? `${base.label} продаёт Тикетпро — открыть нельзя`
            : `${base.label} нельзя открыть: у места нет цены` },
        { status: 400 },
      );
    }
    overrides = draft;
  }

  await prisma.slot.update({
    where: { id },
    data: {
      seatSaleOverrides:
        Object.keys(overrides).length === 0 ? Prisma.DbNull : (overrides as Prisma.InputJsonValue),
      capacity: buildConcertSeats(slot, overrides).filter((seat) => seat.selectable).length,
    },
  });

  return jsonWithCors(req, { ok: true, overrides });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  const { id } = await ctx.params;
  const slot = await prisma.slot.findUnique({ where: { id } });
  if (!slot || !isConcertSlotKind(slot.kind)) {
    return jsonWithCors(req, { error: "NOT_FOUND", message: "Сеанс не найден" }, { status: 404 });
  }

  await prisma.slot.update({
    where: { id },
    data: {
      seatSaleOverrides: Prisma.DbNull,
      capacity: buildConcertSeats(slot, {}).filter((seat) => seat.selectable).length,
    },
  });

  return jsonWithCors(req, { ok: true, overrides: {} });
}
