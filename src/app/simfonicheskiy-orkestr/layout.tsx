import { Inter } from "next/font/google";
import "../sady-snovideniy/sady-snovideniy.css";
import "../koncert-vivaldi/vivaldi.css";
import "../../components/hall-seat-map.css";
import "./symphony.css";

const inter = Inter({
  subsets: ["latin", "cyrillic"],
  weight: ["200", "300", "400", "500", "600", "700"],
  variable: "--god-font",
  display: "swap",
});

export default function SymphonyLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return <div className={`${inter.variable} ${inter.className} god-root god-root--burgundy`}>{children}</div>;
}
