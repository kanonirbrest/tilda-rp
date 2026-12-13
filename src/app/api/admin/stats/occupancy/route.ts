import { adminCorsHeaders, jsonWithCors, requireAdmin } from "@/lib/admin-api";
import { loadOccupancyForRequest } from "@/lib/occupancy-api";

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: adminCorsHeaders(req) });
}

/** Загрузка сеансов Дома Рождества за день: GET ?date=YYYY-MM-DD (без date — сегодня или ближайший день). */
export async function GET(req: Request) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  const result = await loadOccupancyForRequest(req);
  if (!result.ok) {
    return jsonWithCors(req, result.body, { status: result.status });
  }
  return jsonWithCors(req, result.data);
}
