import { prisma } from "@/lib/prisma";
import {
  dateKeyInTz,
  getExhibitionTimezone,
  timeKeyInTz,
  wallDayUtcRange,
} from "@/lib/exhibition-time";
import { DOM_ROZHDESTVA_SLOT_KIND } from "@/lib/slot-kind";
import {
  getTicketproConfig,
  getTicketproEventStat,
  ticketproOccupiedCount,
  TicketproError,
} from "@/lib/ticketpro";
import { loadCashDeskSheetForDate, loadOccupancySheetForDate } from "@/lib/occupancy-sheet";

/** Сколько дней назад показывать в выборе дат. */
const DAYS_BACK = 7;

/**
 * Ticketpro по сеансу.
 * ok — данные получены. unmapped — у сеанса не задан ticketproEventId.
 * unavailable — не настроено или Ticketpro не ответил; колонки показываются как «н/д».
 */
export type TicketproSlotStats =
  | {
      status: "ok";
      /** Оплаченные билеты Ticketpro (без безнала + оплаченный безнал). В занятость входит. */
      sold: number;
      /** Свободные места по данным Ticketpro. Для сверки с нашим остатком. */
      freeCount: number;
    }
  | { status: "unmapped" }
  | { status: "unavailable"; reason: "not_configured" | "error" };

/** Количество из вкладки Google-таблицы («безнал» или «группы»). */
export type SheetSlotStats =
  | { status: "ok"; count: number }
  | { status: "unavailable" };

export type OccupancySlot = {
  slotId: string;
  title: string;
  timeKey: string;
  /** null — лимит не задан. */
  capacity: number | null;
  /** QR-билеты: печатные QR, зарегистрированные на сеанс и оплаченные. */
  printRegistered: number;
  /** Билеты, купленные через сайт (оплаченные, без возвратов). */
  sold: number;
  /** Ticketpro. */
  ticketpro: TicketproSlotStats;
  /** Безнал из Google-таблицы (вкладки не «группы»). В занятость входит. */
  cashSheet: SheetSlotStats;
  /** Группы из Google-таблицы (вкладка с «групп» в названии). В занятость входит. */
  groupsSheet: SheetSlotStats;
  /** Касса из отдельной Google-таблицы продаж кассы. В занятость входит. */
  cashDeskSheet: SheetSlotStats;
  /** Занято = QR-билеты + билеты наши + Ticketpro sold + безнал + группы + касса. */
  taken: number;
  /** null — лимит не задан. */
  free: number | null;
  /** Неоплаченные заказы (PENDING) у нас. В занятость не входят. */
  unpaid: number;
  /** Возвращённые билеты у нас (refundedAt != null или заказ REFUNDED). В занятость не входят. */
  refunded: number;
  ticketproEventId: string | null;
};

export type OccupancyTotals = {
  /** null — хотя бы у одного сеанса лимит не задан. */
  capacity: number | null;
  taken: number;
  /** null — как capacity. */
  free: number | null;
  printRegistered: number;
  sold: number;
  unpaid: number;
  refunded: number;
  ticketproSold: number;
  /** true — по части сеансов Ticketpro не получен, итог занятости неполный. */
  ticketproIncomplete: boolean;
  /** Безнал из Google-таблицы за день. */
  cashSheetSold: number;
  /** Группы из Google-таблицы за день. */
  groupsSheetSold: number;
  /** true — Google-таблица (безнал/группы) недоступна, итог занятости неполный. */
  cashSheetUnavailable: boolean;
  /** Продажи кассы из Google-таблицы за день. */
  cashDeskSheetSold: number;
  /** true — Google-таблица кассы недоступна, итог занятости неполный. */
  cashDeskSheetUnavailable: boolean;
};

export type OccupancyResponse = {
  timezone: string;
  date: string;
  /** Календарные дни с сеансами Дома Рождества (от недавнего прошлого вперёд). */
  days: string[];
  slots: OccupancySlot[];
  totals: OccupancyTotals;
};

function emptyTotals(): OccupancyTotals {
  return {
    capacity: 0,
    taken: 0,
    free: 0,
    printRegistered: 0,
    sold: 0,
    unpaid: 0,
    refunded: 0,
    ticketproSold: 0,
    ticketproIncomplete: false,
    cashSheetSold: 0,
    groupsSheetSold: 0,
    cashSheetUnavailable: false,
    cashDeskSheetSold: 0,
    cashDeskSheetUnavailable: false,
  };
}

/** Дни с активными сеансами Дома Рождества, начиная с DAYS_BACK дней назад. */
export async function listDomRozhdestvaOccupancyDays(tz: string, now = new Date()): Promise<string[]> {
  const fromKey = dateKeyInTz(new Date(now.getTime() - DAYS_BACK * 86_400_000), tz);
  const slots = await prisma.slot.findMany({
    where: { kind: DOM_ROZHDESTVA_SLOT_KIND, active: true },
    select: { startsAt: true },
  });
  const keys = new Set<string>();
  for (const s of slots) {
    const dk = dateKeyInTz(s.startsAt, tz);
    if (dk >= fromKey) keys.add(dk);
  }
  return [...keys].sort();
}

/** Выбор дня по умолчанию: сегодня, иначе ближайший будущий день, иначе последний. */
function defaultDate(days: string[], todayKey: string): string {
  if (days.includes(todayKey)) return todayKey;
  return days.find((d) => d >= todayKey) ?? days[days.length - 1] ?? todayKey;
}

/** Статистика Ticketpro по сеансу. Ошибка не роняет страницу: сеанс получает unavailable. */
async function loadTicketproSlot(eventId: string | null): Promise<TicketproSlotStats> {
  if (!eventId) return { status: "unmapped" };
  if (!getTicketproConfig()) return { status: "unavailable", reason: "not_configured" };
  try {
    const st = await getTicketproEventStat(eventId);
    return {
      status: "ok",
      sold: ticketproOccupiedCount(st),
      freeCount: st.freeCount,
    };
  } catch (err) {
    // В лог только код ошибки: без URL, логина и session id.
    console.error("[occupancy] ticketpro", err instanceof TicketproError ? err.code : "UNKNOWN");
    return { status: "unavailable", reason: "error" };
  }
}

/**
 * Загрузка сеансов Дома Рождества за календарный день.
 * Возвраты (refundedAt) и заказы REFUNDED/CANCELLED/FAILED не учитываются.
 */
export async function getDomRozhdestvaOccupancy(
  dateRaw: string | null,
  now = new Date(),
): Promise<OccupancyResponse | null> {
  const tz = getExhibitionTimezone();
  const days = await listDomRozhdestvaOccupancyDays(tz, now);
  const date = dateRaw ?? defaultDate(days, dateKeyInTz(now, tz));

  const range = wallDayUtcRange(date, tz);
  if (!range) return null;

  const slots = await prisma.slot.findMany({
    where: {
      kind: DOM_ROZHDESTVA_SLOT_KIND,
      startsAt: { gte: range.start, lte: range.end },
      OR: [
        { active: true },
        { orders: { some: { status: { in: ["PAID", "PENDING"] } } } },
      ],
    },
    orderBy: { startsAt: "asc" },
    select: {
      id: true,
      title: true,
      startsAt: true,
      capacity: true,
      ticketproEventId: true,
    },
  });

  const ids = slots.map((s) => s.id);
  const bySlot = new Map<string, { printRegistered: number; sold: number; unpaid: number; refunded: number }>();
  for (const id of ids) bySlot.set(id, { printRegistered: 0, sold: 0, unpaid: 0, refunded: 0 });

  if (ids.length > 0) {
    const tickets = await prisma.ticket.findMany({
      where: {
        order: {
          slotId: { in: ids },
          status: { in: ["PAID", "PENDING", "REFUNDED"] },
        },
      },
      select: {
        source: true,
        refundedAt: true,
        order: { select: { slotId: true, status: true } },
      },
    });

    for (const t of tickets) {
      if (!t.order) continue;
      const acc = bySlot.get(t.order.slotId);
      if (!acc) continue;
      if (t.refundedAt != null || t.order.status === "REFUNDED") {
        // Возвраты показываем отдельной колонкой; в занятость (квоту) не входят.
        acc.refunded += 1;
      } else if (t.order.status === "PENDING") {
        acc.unpaid += 1;
      } else if (t.source === "PRINT") {
        // Печатный QR регистрируется на сеанс через заказ на 0 ₽ — это QR-билет.
        acc.printRegistered += 1;
      } else {
        acc.sold += 1;
      }
    }
  }

  const [tpStats, sheetResult, cashDeskResult] = await Promise.all([
    Promise.all(slots.map((s) => loadTicketproSlot(s.ticketproEventId))),
    loadOccupancySheetForDate(date, { fresh: true }),
    loadCashDeskSheetForDate(date, { fresh: true }),
  ]);

  const totals = emptyTotals();
  totals.cashSheetUnavailable = sheetResult.status !== "ok";
  totals.cashDeskSheetUnavailable = cashDeskResult.status !== "ok";
  const capacityUnlimited = slots.some((s) => s.capacity == null);
  const rows: OccupancySlot[] = slots.map((s, i) => {
    const acc = bySlot.get(s.id)!;
    const tp = tpStats[i]!;
    const timeKey = timeKeyInTz(s.startsAt, tz);
    const tpSold = tp.status === "ok" ? tp.sold : 0;
    const cashSheet: SheetSlotStats =
      sheetResult.status === "ok"
        ? { status: "ok", count: sheetResult.cashByTimeKey.get(timeKey) ?? 0 }
        : { status: "unavailable" };
    const groupsSheet: SheetSlotStats =
      sheetResult.status === "ok"
        ? { status: "ok", count: sheetResult.groupsByTimeKey.get(timeKey) ?? 0 }
        : { status: "unavailable" };
    const cashDeskSheet: SheetSlotStats =
      cashDeskResult.status === "ok"
        ? { status: "ok", count: cashDeskResult.byTimeKey.get(timeKey) ?? 0 }
        : { status: "unavailable" };
    const cashCount = cashSheet.status === "ok" ? cashSheet.count : 0;
    const groupsCount = groupsSheet.status === "ok" ? groupsSheet.count : 0;
    const cashDeskCount = cashDeskSheet.status === "ok" ? cashDeskSheet.count : 0;
    const taken = acc.printRegistered + acc.sold + tpSold + cashCount + groupsCount + cashDeskCount;
    const free = s.capacity == null ? null : Math.max(0, s.capacity - taken);

    totals.taken += taken;
    totals.printRegistered += acc.printRegistered;
    totals.sold += acc.sold;
    totals.unpaid += acc.unpaid;
    totals.refunded += acc.refunded;
    totals.ticketproSold += tpSold;
    totals.cashSheetSold += cashCount;
    totals.groupsSheetSold += groupsCount;
    totals.cashDeskSheetSold += cashDeskCount;
    if (tp.status !== "ok") totals.ticketproIncomplete = true;
    if (s.capacity != null) totals.capacity = (totals.capacity ?? 0) + s.capacity;

    return {
      slotId: s.id,
      title: s.title,
      timeKey,
      capacity: s.capacity,
      printRegistered: acc.printRegistered,
      sold: acc.sold,
      ticketpro: tp,
      cashSheet,
      groupsSheet,
      cashDeskSheet,
      taken,
      free,
      unpaid: acc.unpaid,
      refunded: acc.refunded,
      ticketproEventId: s.ticketproEventId,
    };
  });

  totals.capacity = capacityUnlimited ? null : (totals.capacity ?? 0);
  totals.free = totals.capacity == null ? null : Math.max(0, totals.capacity - totals.taken);

  return { timezone: tz, date, days, slots: rows, totals };
}
