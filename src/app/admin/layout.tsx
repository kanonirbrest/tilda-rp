import type { Metadata } from "next";
import "react-day-picker/style.css";
import "./admin.css";

export const metadata: Metadata = {
  title: "Админка — билеты",
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <div className="admin-root">{children}</div>;
}
