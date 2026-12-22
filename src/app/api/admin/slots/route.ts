import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { adminCorsHeaders, jsonWithCors, requireAdmin } from "@/lib/admin-api";
import { getExhibitionTimezone, dateKeyInTz, timeKeyInTz } from "@/lib/exhibition-time";
import { expireStalePendingOrders } from "@/lib/expire-pending-orders";
import { ensureDomRozhdestvaSlots } from "@/lib/dom-rozhdestva/ensure-slots";
import { ensureGatsbySlot } from "@/lib/gatsby/ensure-slot";
import { ensureGardensSlots } from "@/lib/gardens-of-dreams/ensure-slots";
import { normalizeSlotKind } from "@/lib/slot-kind";
import { slotOrderLineStatsMap } from "@/lib/slot-order-line-stats";

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: adminCorsHeaders(req) });
}

export async function GET(req: Request) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  await expireStalePendingOrders();
  /** Сеансы «Сады сновидений» и «Дом Рождества» из расписания в коде — иначе не видны, пока никто не открыл витрину. */
  await ensureGardensSlots();
  await ensureDomRozhdestvaSlots();
  await ensureGatsbySlot();

  const url = new URL(req.url);
  const activeOnly = url.searchParams.get("active") !== "all";

  const slots = await prisma.slot.findMany({
    where: activeOnly ? { active: true, giftOpenDate: false } : { giftOpenDate: false },
    orderBy: { startsAt: "asc" },
  });

  const tz = getExhibitionTimezone();
  const stats = await slotOrderLineStatsMap(slots.map((s) => s.id));

  const payload = slots.map((s) => {
    const st = stats.get(s.id)!;
    return {
      id: s.id,
      kind: s.kind,
      title: s.title,
      startsAt: s.startsAt.toISOString(),
      dateKey: dateKeyInTz(s.startsAt, tz),
      timeKey: timeKeyInTz(s.startsAt, tz),
      capacity: s.capacity,
      soldPaid: st.soldPaid,
      pendingReserved: st.pendingReserved,
      priceCents: s.priceCents,
      priceAdultCents: s.priceAdultCents,
      priceChildCents: s.priceChildCents,
      priceConcessionCents: s.priceConcessionCents,
      currency: s.currency,
      active: s.active,
      registrationOpen: s.registrationOpen,
      salesOpen: s.salesOpen,
      ticketproEventId: s.ticketproEventId,
    };
  });

  return jsonWithCors(req, { timezone: tz, slots: payload });
}

const createBody = z.object({
  kind: z.string().trim().max(64).optional(),
  title: z.string().min(1).max(500),
  startsAt: z.string().datetime({ offset: true }),
  capacity: z.number().int().positive().nullable().optional(),
  priceCents: z.number().int().nonnegative(),
  priceAdultCents: z.number().int().nonnegative().nullable().optional(),
  priceChildCents: z.number().int().nonnegative().nullable().optional(),
  priceConcessionCents: z.number().int().nonnegative().nullable().optional(),
  currency: z.string().min(1).max(8).optional(),
  active: z.boolean().optional(),
});

export async function POST(req: Request) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  let body: z.infer<typeof createBody>;
  try {
    body = createBody.parse(await req.json());
  } catch (e) {
    return jsonWithCors(req, { error: "BAD_REQUEST", message: String(e) }, { status: 400 });
  }

  const slot = await prisma.slot.create({
    data: {
      title: body.title.trim(),
      kind: normalizeSlotKind(body.kind),
      startsAt: new Date(body.startsAt),
      capacity: body.capacity ?? null,
      priceCents: body.priceCents,
      priceAdultCents: body.priceAdultCents ?? null,
      priceChildCents: body.priceChildCents ?? null,
      priceConcessionCents: body.priceConcessionCents ?? null,
      currency: body.currency ?? "BYN",
      active: body.active ?? true,
    },
  });

  return jsonWithCors(req, { slot: { id: slot.id } }, { status: 201 });
}
