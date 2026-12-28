import type { Metadata } from "next";
import "react-day-picker/style.css";
import "../admin/admin.css";

export const metadata: Metadata = {
  title: "Касса — загрузка сеансов",
  robots: { index: false, follow: false },
};

export default function KassaLayout({ children }: { children: React.ReactNode }) {
  return <div className="admin-root">{children}</div>;
}
