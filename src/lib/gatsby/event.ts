import type { TicketTier } from "@prisma/client";
import { GATSBY_DOM_ROZHDESTVA_SLOT_KIND } from "@/lib/slot-kind";

/** Иммерсивная вечеринка в Доме Рождества. */
export const GATSBY_EVENT = {
  kind: GATSBY_DOM_ROZHDESTVA_SLOT_KIND,
  title: "«Ночь в стиле Гэтсби» иммерсивная вечеринка",
  date: "2027-01-02",
  time: "21:00",
  path: "/noch-v-stile-getsbi",
  ageRating: "18+",
  capacity: 600,
  /** Стандарт — полный вход без дресс-кода. */
  standardCents: 60_00,
  /** Dress-code Гэтсби — дешевле при элементе стиля 1920-х. */
  dressCodeCents: 50_00,
} as const;

export const GATSBY_DRESS_CODE_HINT = "Действует при наличии элемента стиля 1920х";
export const GATSBY_STANDARD_HINT = "Действует на вход без дресс-кода";

export function isGatsbySlotKind(kind: string | null | undefined): boolean {
  return kind === GATSBY_EVENT.kind;
}

/** Dress-code — CONCESSION (50), Стандарт — ADULT (60). */
export function gatsbyTierLabel(tier: TicketTier | null | undefined): string {
  if (tier === "CONCESSION") return "Dress-code Гэтсби";
  if (tier === "ADULT") return "Стандарт";
  return tier ? String(tier) : "";
}
