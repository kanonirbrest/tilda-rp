/**
 * Концерты в зале Дома Рождества (секторы A и B, 352 места).
 * Новое мероприятие — новая запись в HALL_EVENTS и страница витрины.
 * У каждого свой kind: по нему разделяются статистика, промокоды, письма и билеты.
 */
export type HallSector = "A" | "B";

export type HallEvent = {
  kind: string;
  title: string;
  date: string;
  time: string;
  /** Вход на выставку до начала концерта (как на PDF). */
  entryTime?: string;
  /** Возрастной ценз на билете, например `6+`. */
  ageRating?: string;
  path: string;
  /** Цена ряда в копейках. null — ряд без цены (открыть в продажу нельзя). */
  rowPriceCents: (sector: HallSector, row: number) => number | null;
  /** Открыт ли ряд в продажу по умолчанию (без ручных оверрайдов в админке). */
  isDefaultOnSale: (sector: HallSector, row: number) => boolean;
};

/** Сетка цен симметрична для секторов A и B; по умолчанию в продаже только B. */
function symphonyRowPriceCents(_sector: HallSector, row: number): number {
  if (row <= 4) return 14_000;
  if (row <= 8) return 12_500;
  if (row === 9) return 11_500;
  if (row <= 14) return 10_500;
  return 9_000;
}

export const SYMPHONY_EVENT: HallEvent = {
  kind: "SYMPHONY_DOM_ROZHDESTVA",
  title: "Симфонический оркестр в Доме Рождества",
  date: "2027-01-06",
  time: "21:00",
  entryTime: "20:30",
  ageRating: "6+",
  path: "/simfonicheskiy-orkestr",
  rowPriceCents: symphonyRowPriceCents,
  isDefaultOnSale: (sector) => sector === "B",
};

export const HALL_EVENTS: HallEvent[] = [SYMPHONY_EVENT];

export function hallEventByKind(kind: string | null | undefined): HallEvent | undefined {
  return HALL_EVENTS.find((event) => event.kind === kind);
}
