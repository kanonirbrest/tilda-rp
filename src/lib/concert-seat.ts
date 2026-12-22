/** Место на схеме концертного зала: общее для Вивальди и зала Дома Рождества. */
export type ConcertSeat = {
  key: string;
  sector: "A" | "B" | "C";
  row: number;
  seat: number;
  priceCents: number;
  selectable: boolean;
  availability: "sale" | "ticketpro" | "reserved";
  label: string;
};
