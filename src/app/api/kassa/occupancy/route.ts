import { NextResponse } from "next/server";
import { requireCashierOrAdmin } from "@/lib/auth-kassa";
import { loadOccupancyForRequest } from "@/lib/occupancy-api";

/** Загрузка сеансов для кассы. Только кассир или админка. */
export async function GET(req: Request) {
  const deny = await requireCashierOrAdmin();
  if (deny) return deny;

  const result = await loadOccupancyForRequest(req);
  if (!result.ok) {
    return NextResponse.json(result.body, { status: result.status });
  }
  return NextResponse.json(result.data);
}
