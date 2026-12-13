import { getDomRozhdestvaOccupancy, type OccupancyResponse } from "@/lib/admin-occupancy";
import { ensureDomRozhdestvaSlots } from "@/lib/dom-rozhdestva/ensure-slots";
import { expireStalePendingOrders } from "@/lib/expire-pending-orders";

export type OccupancyLoadResult =
  | { ok: true; data: OccupancyResponse }
  | { ok: false; status: number; body: { error: string; message: string } };

/** Общая загрузка занятости для /api/admin/stats/occupancy и /api/kassa/occupancy. */
export async function loadOccupancyForRequest(req: Request): Promise<OccupancyLoadResult> {
  await expireStalePendingOrders();
  await ensureDomRozhdestvaSlots();

  const url = new URL(req.url);
  const raw = url.searchParams.get("date")?.trim() || null;
  if (raw && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return { ok: false, status: 400, body: { error: "BAD_REQUEST", message: "Укажите date=YYYY-MM-DD" } };
  }

  const data = await getDomRozhdestvaOccupancy(raw);
  if (!data) {
    return { ok: false, status: 400, body: { error: "BAD_REQUEST", message: "Некорректная дата" } };
  }
  return { ok: true, data };
}
