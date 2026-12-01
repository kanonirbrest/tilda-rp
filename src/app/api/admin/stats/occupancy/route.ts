import { adminCorsHeaders, jsonWithCors, requireAdmin } from "@/lib/admin-api";
import { getDomRozhdestvaOccupancy } from "@/lib/admin-occupancy";
import { ensureDomRozhdestvaSlots } from "@/lib/dom-rozhdestva/ensure-slots";
import { expireStalePendingOrders } from "@/lib/expire-pending-orders";

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: adminCorsHeaders(req) });
}

/** Загрузка сеансов Дома Рождества за день: GET ?date=YYYY-MM-DD (без date — сегодня или ближайший день). */
export async function GET(req: Request) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  await expireStalePendingOrders();
  await ensureDomRozhdestvaSlots();

  const url = new URL(req.url);
  const raw = url.searchParams.get("date")?.trim() || null;
  if (raw && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return jsonWithCors(req, { error: "BAD_REQUEST", message: "Укажите date=YYYY-MM-DD" }, { status: 400 });
  }

  const result = await getDomRozhdestvaOccupancy(raw);
  if (!result) {
    return jsonWithCors(req, { error: "BAD_REQUEST", message: "Некорректная дата" }, { status: 400 });
  }
  return jsonWithCors(req, result);
}
