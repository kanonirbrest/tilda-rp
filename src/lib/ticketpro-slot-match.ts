import { prisma } from "@/lib/prisma";
import { dateKeyInTz, getExhibitionTimezone, timeKeyInTz } from "@/lib/exhibition-time";
import { DOM_ROZHDESTVA_SLOT_KIND } from "@/lib/slot-kind";
import { listTicketproEvents } from "@/lib/ticketpro";

/** Название мероприятий Дома Рождества в Ticketpro. Сравнение без учёта регистра. */
const DR_NAME_MARKER = "дом рождества";

export type SlotMatchProblem = {
  slotId: string;
  title: string;
  /** Локальное время сеанса «YYYY-MM-DD HH:MM» (Минск). */
  when: string;
  reason: "no_event" | "ambiguous" | "taken";
};

export type SlotMatchResult = {
  dryRun: boolean;
  /** Активных сеансов Дома Рождества. */
  totalSlots: number;
  /** Мероприятий Дома Рождества в Ticketpro. */
  ticketproEvents: number;
  /** Уже был задан ticketproEventId, не трогаем. */
  alreadySet: number;
  /** Найдено однозначное совпадение. */
  matched: number;
  /** Записано в БД (0 при dryRun). */
  written: number;
  problems: SlotMatchProblem[];
};

/**
 * Сопоставление сеансов Дома Рождества с мероприятиями Ticketpro по дате и времени начала.
 * Пишем только пустой ticketproEventId и только при ровно одном совпадении.
 * Уже занятое мероприятие другим сеансом не назначаем повторно.
 */
export async function matchDomRozhdestvaSlots(opts: { dryRun: boolean }): Promise<SlotMatchResult> {
  const tz = getExhibitionTimezone();

  const slots = await prisma.slot.findMany({
    where: { kind: DOM_ROZHDESTVA_SLOT_KIND, active: true },
    orderBy: { startsAt: "asc" },
    select: { id: true, title: true, startsAt: true, ticketproEventId: true },
  });

  const events = await listTicketproEvents();
  const drEvents = events.filter((e) => e.nameRu.toLowerCase().includes(DR_NAME_MARKER));

  // Ключ «YYYY-MM-DD HH:MM» → id мероприятий Ticketpro с таким стартом.
  const byWhen = new Map<string, Set<string>>();
  for (const ev of drEvents) {
    const key = ev.dateTimeFrom.slice(0, 16);
    const set = byWhen.get(key) ?? new Set<string>();
    set.add(ev.id);
    byWhen.set(key, set);
  }

  // Мероприятия, которые уже закреплены за сеансами. Их не назначаем второму сеансу.
  const takenIds = new Set(slots.map((s) => s.ticketproEventId).filter((v): v is string => !!v));

  const problems: SlotMatchProblem[] = [];
  const updates: Array<{ id: string; ticketproEventId: string }> = [];
  let alreadySet = 0;
  let matched = 0;

  for (const s of slots) {
    if (s.ticketproEventId) {
      alreadySet++;
      continue;
    }
    const when = `${dateKeyInTz(s.startsAt, tz)} ${timeKeyInTz(s.startsAt, tz)}`;
    const ids = [...(byWhen.get(when) ?? [])];
    const base = { slotId: s.id, title: s.title, when };

    if (ids.length === 0) {
      problems.push({ ...base, reason: "no_event" });
      continue;
    }
    if (ids.length > 1) {
      problems.push({ ...base, reason: "ambiguous" });
      continue;
    }
    const eventId = ids[0]!;
    if (takenIds.has(eventId)) {
      problems.push({ ...base, reason: "taken" });
      continue;
    }
    matched++;
    takenIds.add(eventId);
    updates.push({ id: s.id, ticketproEventId: eventId });
  }

  let written = 0;
  if (!opts.dryRun && updates.length > 0) {
    await prisma.$transaction(
      updates.map((u) =>
        prisma.slot.update({ where: { id: u.id }, data: { ticketproEventId: u.ticketproEventId } }),
      ),
    );
    written = updates.length;
  }

  return {
    dryRun: opts.dryRun,
    totalSlots: slots.length,
    ticketproEvents: drEvents.length,
    alreadySet,
    matched,
    written,
    problems,
  };
}
