import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { ADMIN_UI_COOKIE, verifyAdminUiSessionToken } from "@/lib/auth-admin-ui";
import { getStaffFromCookies } from "@/lib/auth-staff";

async function isAdminUiCookie(): Promise<boolean> {
  const jar = await cookies();
  const raw = jar.get(ADMIN_UI_COOKIE)?.value;
  if (!raw) return false;
  return verifyAdminUiSessionToken(raw);
}

/** Кассир (роль CASHIER) или сессия админки. Сканер и аноним — 401. */
export async function requireCashierOrAdmin(): Promise<NextResponse | null> {
  if (await isAdminUiCookie()) return null;
  const staff = await getStaffFromCookies();
  if (staff?.role === "CASHIER") return null;
  return NextResponse.json(
    { error: "UNAUTHORIZED", message: "Войдите на странице /kassa" },
    { status: 401 },
  );
}

export function staffForbiddenIfCashier(staff: { role: string }): NextResponse | null {
  if (staff.role !== "CASHIER") return null;
  return NextResponse.json(
    { error: "FORBIDDEN", message: "Кассиру доступна только страница /kassa" },
    { status: 403 },
  );
}
