import type { Metadata } from "next";
import { VivaldiTicketsPage } from "@/components/vivaldi-tickets-page";
import { SYMPHONY_EVENT } from "@/lib/hall/events";
import { buildHallSeatMap } from "@/lib/hall/seat-map";

export const metadata: Metadata = {
  title: "Симфонический оркестр в Доме Рождества — 6 января — билеты",
  description:
    "Симфонический оркестр в Доме Рождества, 6 января 2027, 21:00. Выбор мест и покупка билетов.",
};

export default function SymphonyPage() {
  return (
    <VivaldiTicketsPage
      initialSeats={buildHallSeatMap(SYMPHONY_EVENT)}
      date={SYMPHONY_EVENT.date}
      time={SYMPHONY_EVENT.time}
      title={SYMPHONY_EVENT.title}
      hallKind={SYMPHONY_EVENT.kind}
    />
  );
}
