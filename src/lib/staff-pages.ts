import { redirect } from "next/navigation";
import { getStaffFromCookies } from "@/lib/auth-staff";
import { CASHIER_HOME } from "@/lib/staff-home";

/** Кассир не должен видеть сканер и проверку билетов. */
export async function redirectCashierToKassa() {
  const staff = await getStaffFromCookies();
  if (staff?.role === "CASHIER") redirect(CASHIER_HOME);
}
