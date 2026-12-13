import { redirect } from "next/navigation";
import { getStaffFromCookies } from "@/lib/auth-staff";
import { SCANNER_HOME } from "@/lib/staff-home";
import { StaffLoginForm } from "@/app/staff/login/ui";
import { KassaOccupancy } from "./kassa-occupancy";

export default async function KassaPage() {
  const staff = await getStaffFromCookies();
  if (staff && staff.role !== "CASHIER") {
    redirect(SCANNER_HOME);
  }

  if (!staff) {
    return (
      <div className="admin-inner admin-login">
        <div className="admin-login-card">
          <h1 className="admin-login-title">Касса</h1>
          <p className="admin-login-sub">Загрузка сеансов Дома Рождества. Другие разделы недоступны.</p>
          <StaffLoginForm nextPath="/kassa" embedded />
        </div>
      </div>
    );
  }

  return <KassaOccupancy />;
}
