"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { GardensSeatSalesEditor } from "@/components/gardens-seat-sales-editor";
import { GATSBY_EVENT, gatsbyTierLabel, isGatsbySlotKind } from "@/lib/gatsby/event";
import { HALL_EVENTS, hallEventByKind } from "@/lib/hall/events";
import { isConcertSlotKind } from "@/lib/concert-seats";
import { VivaldiSeatStaff } from "@/components/vivaldi-seat-staff";
import { DomRozhdestvaInvite } from "@/components/dom-rozhdestva-invite";
import { PrintTicketsAdmin } from "@/components/print-tickets-admin";
import {
  formatMinorUnits,
  minorToMajorNumber,
  parseMajorUnitsToMinor,
  parseOptionalMajorUnitsToMinor,
} from "@/lib/money";
import {
  BELYE_NOCHI_18_SLOT_KIND,
  DOM_ROZHDESTVA_SLOT_KIND,
  GARDENS_OF_DREAMS_SLOT_KIND,
  GATSBY_DOM_ROZHDESTVA_SLOT_KIND,
  NEBO_REKA_SLOT_KIND,
  VIVALDI_CONCERT_SLOT_KIND,
  NIGHT_OF_MUSEUMS_SLOT_KIND,
  SLOT_KIND_OPTIONS,
} from "@/lib/slot-kind";
import {
  getExhibitionTimezone,
  wallDateAndTimeToUtc,
  wallDatetimeLocalInputToUtc,
} from "@/lib/exhibition-time";
import { formatDisplayDateTime } from "@/lib/format-display-datetime";
import { tierTicketSingularRu } from "@/lib/slot-pricing";
import { storefrontPageHref } from "@/lib/storefront-return";
import type { TicketTier } from "@prisma/client";

type SlotRow = {
  id: string;
  kind: string;
  title: string;
  startsAt: string;
  dateKey: string;
  timeKey: string;
  capacity: number | null;
  soldPaid: number;
  pendingReserved: number;
  priceCents: number;
  priceAdultCents: number | null;
  priceChildCents: number | null;
  priceConcessionCents: number | null;
  currency: string;
  active: boolean;
  registrationOpen: boolean;
  salesOpen?: boolean;
  ticketproEventId: string | null;
};

type SlotsResponse = { timezone: string; slots: SlotRow[] };

type OrderVisitState = "na" | "not_visited" | "partial" | "visited";

type OrderRow = {
  id: string;
  status: string;
  createdAt: string;
  paidAt: string | null;
  refundedAt: string | null;
  /** Есть checkout-токен или UID транзакции списания (для возврата без ручного parent_uid). */
  hasBepaidReference: boolean;
  /** Ключи магазина, которым оплачен этот заказ, заданы на сервере. */
  bepaidRefundAvailable?: boolean;
  subtotalCents: number;
  discountCents: number;
  amountCents: number;
  refundedCents: number;
  currency: string;
  promoCode: string | null;
  complimentary?: boolean;
  visitState: OrderVisitState;
  visitedAt: string | null;
  tickets: {
    id: string;
    /** Для ссылки «Скачать PDF» (`/api/tickets/:token/pdf`). */
    publicToken: string;
    tier: TicketTier | null;
    admissionCount: number;
    seatKey: string | null;
    seatLabel: string | null;
    usedAt: string | null;
    refundedAt: string | null;
  }[];
  customer: { name: string; email: string; phone: string };
  slot: { id: string; kind: string; title: string; startsAt: string; dateKey: string };
  lines: { tier: string; quantity: number; unitPriceCents: number }[];
};

type PromoRow = {
  id: string;
  code: string;
  active: boolean;
  /** null — все витрины */
  slotKind: string | null;
  discountKind: "PERCENT" | "FIXED_CENTS";
  discountValue: number;
  maxUses: number | null;
  validFrom: string | null;
  validUntil: string | null;
  createdAt: string;
  reservedOrders: number;
};

type OrdersResponse = {
  total: number;
  limit: number;
  offset: number;
  truncated?: boolean;
  bepaidRefundAvailable: boolean;
  facets?: { kinds: string[]; dates: string[] };
  orders: OrderRow[];
};

type TabId = "orders" | "schedule" | "stats" | "stats-sessions" | "promos" | "print";

type CheckInStatsStatus = "all" | "checked_in" | "not_checked_in";

type CheckInStatsBySlot = {
  slotId: string;
  title: string;
  dateKey?: string;
  timeKey: string;
  ticketsTotal: number;
  ticketsCheckedIn: number;
  ticketsNotCheckedIn: number;
  peopleTotal: number;
  peopleCheckedIn: number;
  peopleNotCheckedIn: number;
};

type CheckInStatsResponse = {
  timezone: string;
  date: string;
  dateFrom?: string;
  dateTo?: string;
  slotId: string | null;
  slotKind: string | null;
  status: CheckInStatsStatus;
  ticketsTotal: number;
  ticketsCheckedIn: number;
  ticketsNotCheckedIn: number;
  peopleTotal: number;
  peopleCheckedIn: number;
  peopleNotCheckedIn: number;
  countTickets: number;
  countPeople: number;
  bySlot: CheckInStatsBySlot[];
};

type TierSoldCounts = {
  adult: number;
  child: number;
  concession: number;
  group?: number;
  unknown: number;
  total: number;
};

type SalesStatsBySlot = {
  slotId: string;
  title: string;
  dateKey?: string;
  timeKey: string;
  adult: number;
  child: number;
  concession: number;
  group?: number;
  unknown: number;
  total: number;
};

type SalesReportRow = {
  key: string;
  label: string;
  kind: "tier" | "promo";
  quota: number | null;
  reserved: number | null;
  sold: number;
  refunded: number | null;
};

type SalesReport = {
  rows: SalesReportRow[];
  totals: {
    quota: number | null;
    quotaHasUnlimited: boolean;
    reserved: number | null;
    sold: number;
    refunded: number | null;
  };
};

type SalesRevenue = {
  currency: string;
  paidCents: number;
  groupCents?: number;
  refundedCents: number;
  netCents: number;
};

type SalesStatsResponse = {
  timezone: string;
  date: string;
  dateFrom?: string;
  dateTo?: string;
  slotId: string | null;
  slotKind: string | null;
  sold: TierSoldCounts;
  bySlot: SalesStatsBySlot[];
  /** Нет в ответе старого API (в dev админка проксируется на прод до деплоя). */
  report?: SalesReport;
  /** Деньги по оплаченным заказам. Нет в ответе старого API. */
  revenue?: SalesRevenue[];
};

/** Квота в отчёте: у типов билета отдельного лимита нет. */
function salesQuotaCell(quota: number | null, hasUnlimited = false): string {
  if (quota == null) return hasUnlimited ? "∞" : "—";
  return hasUnlimited ? `${quota} + ∞` : String(quota);
}

function salesNumCell(value: number | null): string {
  return value == null ? "—" : String(value);
}

const SALES_PROMO_SPLIT = " с промокодом ";

type SalesReportTreeItem = { row: SalesReportRow; promos: SalesReportRow[] };

/**
 * Промокоды Дома Рождества («Взрослый (будний) 40 с промокодом DR-…») складываем под свою категорию,
 * чтобы их можно было свернуть. Остальные строки остаются как есть.
 */
function groupSalesReportRows(rows: SalesReportRow[]): SalesReportTreeItem[] {
  const tierLabels = new Set(rows.filter((r) => r.kind === "tier").map((r) => r.label));
  const promosByParent = new Map<string, SalesReportRow[]>();
  const top: SalesReportRow[] = [];

  for (const row of rows) {
    const idx = row.kind === "promo" ? row.label.indexOf(SALES_PROMO_SPLIT) : -1;
    const parent = idx > 0 ? row.label.slice(0, idx) : null;
    if (parent && tierLabels.has(parent)) {
      const list = promosByParent.get(parent) ?? [];
      list.push(row);
      promosByParent.set(parent, list);
    } else {
      top.push(row);
    }
  }

  return top.map((row) => ({
    row,
    promos: row.kind === "tier" ? (promosByParent.get(row.label) ?? []) : [],
  }));
}

/** Название строки промокода в разрезе категории: только код. */
function salesPromoCodeTitle(label: string): string {
  const idx = label.indexOf(SALES_PROMO_SPLIT);
  return `Промокод ${idx > 0 ? label.slice(idx + SALES_PROMO_SPLIT.length) : label}`;
}

/** Ответ API без report: показываем продажи по типам, остальные столбцы неизвестны. */
function salesReportFromSold(sold: TierSoldCounts, kind?: string | null): SalesReport {
  const gatsby = isGatsbySlotKind(kind);
  const rows: SalesReportRow[] = [
    ...(gatsby ?
      [
        { key: "tier:CONCESSION", label: "Dress-code Гэтсби", sold: sold.concession },
        { key: "tier:ADULT", label: "Стандарт", sold: sold.adult },
      ]
    : [
        { key: "tier:ADULT", label: "Взрослый", sold: sold.adult },
        { key: "tier:CHILD", label: "Детский", sold: sold.child },
        { key: "tier:CONCESSION", label: "Льготный", sold: sold.concession },
      ]),
    ...(!gatsby && (sold.group ?? 0) > 0 ?
      [{ key: "dr:group", label: "Групповой", sold: sold.group ?? 0 }]
    : []),
    ...(sold.unknown > 0 ? [{ key: "tier:UNKNOWN", label: "Без типа", sold: sold.unknown }] : []),
  ].map((r) => ({ ...r, kind: "tier" as const, quota: null, reserved: null, refunded: null }));

  return {
    rows,
    totals: {
      quota: null,
      quotaHasUnlimited: false,
      reserved: null,
      sold: sold.total,
      refunded: null,
    },
  };
}
const SLOT_KIND_CHOICES = SLOT_KIND_OPTIONS;
const DATE_CHIPS_VISIBLE_LIMIT = 15;

/** Ссылки на публичные страницы покупки билетов (шапка админки). */
const ADMIN_TICKET_STOREFRONTS = [
  { href: "/buy-tickets", label: "Купить билет" },
  { href: "/nightofmuseums", label: "Ночь музеев" },
  { href: "/belye-nochi-18", label: "Белые ночи 18+" },
  { href: "/dom-rozhdestva", label: "Дом Рождества 2026" },
  { href: "/koncert-vivaldi", label: "Вивальди (13 окт)" },
  { href: "/koncert-vivaldi/26-10", label: "Вивальди (26 окт)" },
  ...HALL_EVENTS.map((event) => ({ href: event.path, label: event.title })),
  { href: GATSBY_EVENT.path, label: "Ночь в стиле Гэтсби" },
  { href: "/buy-tickets-summer", label: "Лето (Tilda)" },
  { href: "/buy-tickets-smr", label: "Лето v2" },
  { href: "/sady-snovideniy", label: "Сады сновидений (6 июл)" },
  { href: "/sady-snovideniy-19-07", label: "Сады сновидений (19 июл, 17:00)" },
  { href: "/sady-snovideniy-19-07-2030", label: "Сады сновидений (19 июл, 20:30)" },
  { href: "/sady-snovideniy-20-07", label: "Сады сновидений (20 июл)" },
  { href: "/sady-snovideniy-17-08", label: "Сады сновидений (17 авг)" },
  { href: "/sady-snovideniy-18-08", label: "Сады сновидений (18 авг)" },
  { href: "/sady-snovideniy-07-09", label: "Сады сновидений (7 сен)" },
  { href: "/sady-snovideniy-08-09", label: "Сады сновидений (8 сен)" },
  { href: "/sady-snovideniy-20-10", label: "Сады сновидений (20 окт)" },
  { href: "/sady-snovideniy-07-11", label: "Сады сновидений (7 ноя)" },
] as const;

const ADMIN_STAFF_SCANNERS = [
  { href: "/staff/scan", label: "Сканер телефона" },
  { href: "/staff/scan/terminal", label: "Сканер терминала" },
] as const;

type ScheduleKindFilter = "all" | (typeof SLOT_KIND_CHOICES)[number];

/** Подпись витрины / канала продажи для списка сеансов. */
function slotSalesChannelLabel(kind: string): string {
  if (kind === NEBO_REKA_SLOT_KIND) return "Небо.Река";
  if (kind === NIGHT_OF_MUSEUMS_SLOT_KIND) return "Ночь музеев";
  if (kind === BELYE_NOCHI_18_SLOT_KIND) return "Белые ночи 18+";
  if (kind === GARDENS_OF_DREAMS_SLOT_KIND) return "Сады сновидений";
  if (kind === VIVALDI_CONCERT_SLOT_KIND) return "Времена года. Антонио Вивальди";
  if (kind === DOM_ROZHDESTVA_SLOT_KIND) return "Дом Рождества";
  if (kind === GATSBY_DOM_ROZHDESTVA_SLOT_KIND) return "Ночь в стиле Гэтсби";
  return hallEventByKind(kind)?.title ?? kind;
}

function StorefrontPageLink({
  kind,
  className = "btn btn-secondary",
  children,
}: {
  kind: string;
  className?: string;
  children?: ReactNode;
}) {
  const href = storefrontPageHref(kind);
  if (!href) return null;
  return (
    <a href={href} className={className} target="_blank" rel="noopener noreferrer">
      {children ?? slotSalesChannelLabel(kind)}
    </a>
  );
}

type AdminModal =
  | { type: "none" }
  | { type: "order"; order: OrderRow }
  | { type: "slot-single" }
  | { type: "slot-night" }
  | { type: "slot-belye-nochi" }
  | { type: "slot-bulk" }
  | { type: "slot-edit"; slot: SlotRow }
  | { type: "gardens-seat-sales"; slot: SlotRow }
  | { type: "vivaldi-seats"; slot: SlotRow; mode: "invite" | "sale" }
  | { type: "dom-invite"; slot: SlotRow }
  | { type: "promo-new" }
  | { type: "promo-edit"; promo: PromoRow };

function tierRu(t: string, kind?: string): string {
  if (isGatsbySlotKind(kind)) {
    if (t === "ADULT") return "стандарт";
    if (t === "CONCESSION") return "dress-code";
  }
  if (t === "ADULT") return "взр.";
  if (t === "CHILD") return "дет.";
  return "льг.";
}

/** Для datetime-local и для вырезки локальной даты/времени (календарь браузера). */
function isoToDatetimeLocal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function isoToTimeLocalHHmm(iso: string): string {
  const s = isoToDatetimeLocal(iso);
  const t = s.split("T")[1];
  return t ?? "";
}

function hhMmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((x) => Number.parseInt(x, 10));
  return h * 60 + m;
}

/** Через полночь допустимо (например 21:00–00:00); только нулевая длина интервала — нет. */
function isValidNightOfMuseumsTimeRange(from: string, to: string): boolean {
  return hhMmToMinutes(from) !== hhMmToMinutes(to);
}

/** Точное совпадение даты и времени. Если время в базе чуть другое, а показ в этот день один — берём его. */
function findAdminSlot(
  slots: SlotRow[],
  kind: string,
  dateKey: string,
  timeKey?: string,
): SlotRow | undefined {
  if (timeKey) {
    const exact = slots.find(
      (item) => item.kind === kind && item.dateKey === dateKey && item.timeKey === timeKey,
    );
    if (exact) return exact;
  }
  const sameDay = slots.filter((item) => item.kind === kind && item.dateKey === dateKey);
  return sameDay.length === 1 ? sameDay[0] : undefined;
}

/** Подпись кнопки даты: 2026-04-03 → «3 апр.» без сдвига по TZ */
function formatDateKeyShort(dateKey: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return dateKey;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
}

function visibleDateChipOptions(
  allDates: string[],
  selectedDate: string,
  showAll: boolean,
): string[] {
  if (showAll || allDates.length <= DATE_CHIPS_VISIBLE_LIMIT) {
    return allDates;
  }
  const today = todayDateKey();
  /** Ближайшие к «сегодня» даты (прошлые + будущие), а не только хвост календаря. */
  const withDistance = allDates.map((d) => ({
    d,
    dist: Math.abs(dateKeyDayIndex(d) - dateKeyDayIndex(today)),
  }));
  withDistance.sort((a, b) => a.dist - b.dist || a.d.localeCompare(b.d));
  const near = withDistance.slice(0, DATE_CHIPS_VISIBLE_LIMIT).map((x) => x.d);
  if (allDates.includes(selectedDate) && !near.includes(selectedDate)) {
    near.push(selectedDate);
  }
  return [...new Set(near)].sort();
}

function formatStatsRangeLabel(from: string, to: string): string {
  if (from === to) return formatDateKeyShort(from);
  const fromYear = from.slice(0, 4);
  const toYear = to.slice(0, 4);
  if (fromYear !== toYear) {
    return `${formatDateKeyShort(from)} ${fromYear} — ${formatDateKeyShort(to)} ${toYear}`;
  }
  return `${formatDateKeyShort(from)} — ${formatDateKeyShort(to)}`;
}

function statsWhenLabel(dateKey: string | undefined, timeKey: string, singleDay: boolean): string {
  if (singleDay || !dateKey) return timeKey;
  return `${formatDateKeyShort(dateKey)} ${timeKey}`;
}

function dateKeyDayIndex(dateKey: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return 0;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000;
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const dt = new Date((dateKeyDayIndex(dateKey) + deltaDays) * 86_400_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${p(dt.getUTCMonth() + 1)}-${p(dt.getUTCDate())}`;
}

type StatsPeriod = "day" | "week" | "custom" | "storefront";

const STATS_RANGE_MAX_DAYS = 366;

function AdminDateChips({
  dates,
  selectedDate,
  onSelectDate,
}: {
  dates: string[];
  selectedDate: string;
  onSelectDate: (dateKey: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    setShowAll(false);
  }, [dates]);

  const visible = useMemo(
    () => visibleDateChipOptions(dates, selectedDate, showAll),
    [dates, selectedDate, showAll],
  );

  const canExpand = dates.length > DATE_CHIPS_VISIBLE_LIMIT;

  return (
    <div className="admin-date-chips" role="group" aria-label="Даты с сеансами">
      {visible.map((d) => (
        <button
          key={d}
          type="button"
          className={`admin-chip ${d === selectedDate ? "admin-chip--on" : ""}`}
          onClick={() => onSelectDate(d)}
        >
          {formatDateKeyShort(d)}
        </button>
      ))}
      {canExpand ? (
        <button
          type="button"
          className="admin-chip admin-chip--more"
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
        >
          {showAll ? "Свернуть" : `Показать все (${dates.length})`}
        </button>
      ) : null}
    </div>
  );
}

function todayDateKey(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function isActiveOrderStatus(status: string): boolean {
  const s = status.toLowerCase();
  return s === "pending" || s === "paid" || s === "refunded";
}

/** Неудачная оплата или отмена без оплаты — для отдельного режима просмотра. */
function isUnsuccessfulOrderStatus(status: string): boolean {
  const s = status.toLowerCase();
  return s === "failed" || s === "cancelled";
}

/** Плашка прохода рядом со статусом оплаты (только для PAID). */
function visitPillForOrder(visitState: OrderVisitState): { cls: string; label: string } | null {
  if (visitState === "na") return null;
  if (visitState === "visited") return { cls: "visit-yes", label: "прошёл" };
  if (visitState === "partial") return { cls: "visit-partial", label: "частично" };
  return { cls: "visit-no", label: "не прошёл" };
}

type OrderPayFilter = "all" | "paid" | "pending" | "refunded" | "failed";
type OrderVisitFilter = "all" | "visited" | "not_visited" | "partial" | "not_full";

function orderMatchesFilters(
  o: OrderRow,
  pay: OrderPayFilter,
  visit: OrderVisitFilter,
): boolean {
  const st = o.status.toUpperCase();
  if (pay === "paid" && st !== "PAID") return false;
  if (pay === "pending" && st !== "PENDING") return false;
  if (pay === "refunded" && st !== "REFUNDED") return false;
  if (pay === "failed") {
    if (!isUnsuccessfulOrderStatus(o.status)) return false;
  } else if (pay === "all" && !isActiveOrderStatus(o.status)) return false;

  if (st !== "PAID") {
    return visit === "all";
  }

  if (visit === "all") return true;
  if (visit === "visited") return o.visitState === "visited";
  if (visit === "not_visited") return o.visitState === "not_visited";
  if (visit === "partial") return o.visitState === "partial";
  if (visit === "not_full") return o.visitState === "not_visited" || o.visitState === "partial";
  return true;
}

/** Активные (не возвращённые) билеты в заявке. */
function orderActiveTicketCount(o: OrderRow): number {
  return o.tickets.filter((t) => t.refundedAt == null).length;
}

function truncateText(s: string, max: number): string {
  const t = s.trim();
  if (t.length <= max) return t;
  return `${t.slice(0, Math.max(0, max - 1))}…`;
}

function ticketSeatDisplay(t: Pick<OrderRow["tickets"][0], "seatLabel" | "seatKey">): string | null {
  const label = t.seatLabel?.trim();
  if (label) return label;
  const key = t.seatKey?.trim();
  if (!key) return null;
  const [sector, row, seat] = key.split(":");
  if (sector && row && seat) return `Сектор ${sector}, ряд ${row}, место ${seat}`;
  return key;
}

function orderSeatLabels(o: OrderRow): string[] {
  return o.tickets
    .map((t) => ticketSeatDisplay(t))
    .filter((label): label is string => Boolean(label));
}

/** Краткая строка мест для списка заявок (только если есть посадка). */
function orderSeatListLine(o: OrderRow): string | null {
  const labels = orderSeatLabels(o);
  if (labels.length === 0) return null;
  return labels.join(" · ");
}

/** Сохранённый секрет входа в админку (только клиент; при XSS доступен скриптам). */
const ADMIN_UI_SECRET_STORAGE_KEY = "dei_admin_ui_secret";

function readStoredAdminSecret(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(ADMIN_UI_SECRET_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeStoredAdminSecret(secret: string): void {
  if (typeof window === "undefined") return;
  try {
    if (secret) window.localStorage.setItem(ADMIN_UI_SECRET_STORAGE_KEY, secret);
    else window.localStorage.removeItem(ADMIN_UI_SECRET_STORAGE_KEY);
  } catch {
    /* quota / private mode */
  }
}

function AdminModalFrame({
  title,
  onClose,
  children,
  size = "default",
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  size?: "default" | "wide";
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div
      className="admin-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`admin-modal${size === "wide" ? " admin-modal--wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="admin-modal-head">
          <h2 id="admin-modal-title" className="admin-modal-title">
            {title}
          </h2>
          <button type="button" className="admin-modal-close" onClick={onClose} aria-label="Закрыть">
            ×
          </button>
        </div>
        <div className="admin-modal-body">{children}</div>
      </div>
    </div>
  );
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const text = await r.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* ignore */
  }
  if (!r.ok) {
    const msg =
      json && typeof json === "object" && json !== null && "message" in json ?
        String((json as { message?: string }).message)
      : text || r.statusText;
    throw new Error(msg || `HTTP ${r.status}`);
  }
  return json as T;
}

function OrderSendTicketsPanel({ order }: { order: OrderRow }) {
  const [email, setEmail] = useState(order.customer.email);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const count = orderActiveTicketCount(order);
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  if (order.status.toUpperCase() !== "PAID" || count < 1) return null;

  async function onSend() {
    const to = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return;
    if (!window.confirm(`Отправить билеты (${count}) на ${to}?`)) return;
    setErr("");
    setOk("");
    setBusy(true);
    try {
      const res = await apiFetch<{ to?: string }>(
        `/api/admin/orders/${encodeURIComponent(order.id)}/send-tickets`,
        { method: "POST", body: JSON.stringify({ email: to }) },
      );
      setOk(`Письмо с билетами отправлено на ${res.to ?? to}.`);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-detail__row admin-detail__row--block">
      <span className="admin-detail__k">На почту</span>
      <div className="admin-detail__block">
        <p className="admin-hint admin-hint--tight">
          То же письмо, что после оплаты: PDF во вложении и ссылки на скачивание. Возвращённые билеты не
          включаются.
        </p>
        <div className="admin-field" style={{ marginTop: "0.5rem" }}>
          <label htmlFor={`send-tickets-email-${order.id}`}>Почта</label>
          <input
            id={`send-tickets-email-${order.id}`}
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setOk("");
            }}
            autoComplete="email"
            style={{ width: "100%", maxWidth: "28rem" }}
          />
        </div>
        {err ? (
          <p className="admin-alert admin-alert--err admin-hint--tight" style={{ marginTop: "0.5rem" }}>
            {err}
          </p>
        ) : null}
        {ok ? (
          <p className="admin-alert admin-alert--ok admin-hint--tight" style={{ marginTop: "0.5rem" }}>
            {ok}
          </p>
        ) : null}
        <button
          type="button"
          className={`btn btn-secondary ${busy ? "is-loading" : ""}`}
          style={{ marginTop: "0.75rem" }}
          disabled={!valid || busy}
          onClick={() => void onSend()}
        >
          Отправить билеты
        </button>
      </div>
    </div>
  );
}

function OrderCancelPendingPanel({
  order,
  onDone,
}: {
  order: OrderRow;
  onDone: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  if (order.status.toUpperCase() !== "PENDING") return null;

  async function onCancel() {
    const seats = orderSeatLabels(order);
    const seatsHint = seats.length > 0 ? `\nМеста: ${seats.join(", ")}.` : "";
    if (!window.confirm(`Снять неоплаченную бронь и отменить заявку?${seatsHint}`)) return;
    setErr("");
    setBusy(true);
    try {
      await apiFetch<{ ok?: boolean }>(
        `/api/admin/orders/${encodeURIComponent(order.id)}/cancel-pending`,
        { method: "POST", body: "{}" },
      );
      await onDone();
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-detail__row admin-detail__row--block">
      <span className="admin-detail__k">Неоплаченная бронь</span>
      <div className="admin-detail__block">
        <p className="admin-hint admin-hint--tight">
          Заявка в PENDING держит места на схеме. Можно снять бронь вручную — статус станет CANCELLED.
        </p>
        {err ? (
          <p className="admin-alert admin-alert--err admin-hint--tight" style={{ marginTop: "0.5rem" }}>
            {err}
          </p>
        ) : null}
        <button
          type="button"
          className={`btn btn-secondary ${busy ? "is-loading" : ""}`}
          style={{ marginTop: "0.75rem" }}
          disabled={busy}
          onClick={() => void onCancel()}
        >
          Снять бронь
        </button>
      </div>
    </div>
  );
}

function OrderBepaidRefundPanel({
  order,
  manualParent,
  setManualParent,
  onDone,
}: {
  order: OrderRow;
  manualParent: string;
  setManualParent: (v: string) => void;
  /** `ok` — только что возвращён; `duplicate` — уже был REFUNDED (гонка или повтор). */
  onDone: (kind: "ok" | "duplicate") => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const remainingCents = Math.max(0, order.amountCents - order.refundedCents);
  if (!order.bepaidRefundAvailable || order.status.toUpperCase() !== "PAID" || remainingCents < 1) return null;

  const needsManualParent = !order.hasBepaidReference;
  const canSubmit = !needsManualParent || manualParent.trim().length >= 8;

  async function onRefund() {
    const sum = formatMinorUnits(remainingCents, order.currency);
    if (!window.confirm(`Оформить возврат через bePaid на остаток ${sum}? Заказ будет полностью возвращён.`))
      return;
    setErr("");
    setBusy(true);
    try {
      const body: { parentUid?: string } = {};
      if (needsManualParent) body.parentUid = manualParent.trim();
      const res = await apiFetch<{ ok?: boolean; already?: boolean }>(
        `/api/admin/orders/${encodeURIComponent(order.id)}/refund`,
        {
          method: "POST",
          body: JSON.stringify(body),
        },
      );
      onDone(res.already ? "duplicate" : "ok");
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-detail__row admin-detail__row--block">
      <span className="admin-detail__k">Возврат bePaid</span>
      <div className="admin-detail__block">
        <p className="admin-hint admin-hint--tight">
          Полный возврат остатка: после успеха статус заказа станет REFUNDED, все билеты перестанут
          приниматься.
          {order.refundedCents > 0 ?
            ` Уже возвращено ${formatMinorUnits(order.refundedCents, order.currency)}.`
          : null}
        </p>
        {needsManualParent ? (
          <div className="admin-field" style={{ marginTop: "0.5rem" }}>
            <label htmlFor="refund-parent-uid">parent_uid (из личного кабинета bePaid)</label>
            <input
              id="refund-parent-uid"
              value={manualParent}
              onChange={(e) => setManualParent(e.target.value)}
              placeholder="UID исходной транзакции списания"
              autoComplete="off"
              style={{ width: "100%", maxWidth: "28rem" }}
            />
          </div>
        ) : null}
        {err ? (
          <p className="admin-alert admin-alert--err admin-hint--tight" style={{ marginTop: "0.5rem" }}>
            {err}
          </p>
        ) : null}
        <button
          type="button"
          className={`btn btn-danger ${busy ? "is-loading" : ""}`}
          style={{ marginTop: "0.75rem" }}
          disabled={!canSubmit || busy}
          onClick={() => void onRefund()}
        >
          Вернуть весь остаток
        </button>
      </div>
    </div>
  );
}

function OrderTicketRefundButton({
  order,
  ticket,
  manualParent,
  onDone,
}: {
  order: OrderRow;
  ticket: OrderRow["tickets"][0];
  manualParent: string;
  onDone: () => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const remainingBudget = order.amountCents - order.refundedCents;
  const needsManualParent = !order.hasBepaidReference;
  const canSubmit = !needsManualParent || manualParent.trim().length >= 8;

  if (
    !order.bepaidRefundAvailable ||
    order.status.toUpperCase() !== "PAID" ||
    remainingBudget < 1 ||
    ticket.refundedAt ||
    ticket.usedAt
  ) {
    return null;
  }

  async function onRefund() {
    if (
      !window.confirm(
        "Оформить возврат через bePaid за этот билет? Сумма рассчитывается пропорционально оплате (включая промокод).",
      )
    ) {
      return;
    }
    setErr("");
    setBusy(true);
    try {
      const body: { ticketId: string; parentUid?: string } = { ticketId: ticket.id };
      if (needsManualParent) body.parentUid = manualParent.trim();
      await apiFetch<{ ok?: boolean; already?: boolean }>(
        `/api/admin/orders/${encodeURIComponent(order.id)}/refund-ticket`,
        {
          method: "POST",
          body: JSON.stringify(body),
        },
      );
      await onDone();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("Уже возвращён") || msg.includes("already")) {
        await onDone();
      } else {
        setErr(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        className={`btn btn-danger btn-compact ${busy ? "is-loading" : ""}`}
        disabled={!canSubmit || busy}
        onClick={() => void onRefund()}
      >
        Вернуть этот билет
      </button>
      {err ? (
        <p className="admin-alert admin-alert--err admin-hint--tight" style={{ marginTop: "0.35rem" }}>
          {err}
        </p>
      ) : null}
    </div>
  );
}

function OrderTicketCheckInButton({
  order,
  ticket,
  onDone,
}: {
  order: OrderRow;
  ticket: OrderRow["tickets"][number];
  onDone: (msg: string) => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  if (order.status.toUpperCase() !== "PAID" || ticket.refundedAt || ticket.usedAt) {
    return null;
  }

  async function onCheckIn() {
    if (!window.confirm("Отметить, что клиент прошёл по этому билету? Повторно отсканировать его будет нельзя.")) {
      return;
    }
    setErr("");
    setBusy(true);
    try {
      await apiFetch<{ ok?: boolean; already?: boolean; markedCount?: number }>(
        `/api/admin/orders/${encodeURIComponent(order.id)}/check-in`,
        {
          method: "POST",
          body: JSON.stringify({ ticketId: ticket.id }),
        },
      );
      await onDone("Проход по билету отмечен.");
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        className={`btn btn-primary btn-compact ${busy ? "is-loading" : ""}`}
        disabled={busy}
        onClick={() => void onCheckIn()}
      >
        Клиент прошёл
      </button>
      {err ? (
        <p className="admin-alert admin-alert--err admin-hint--tight" style={{ marginTop: "0.35rem" }}>
          {err}
        </p>
      ) : null}
    </div>
  );
}

function OrderCheckInAllButton({
  order,
  onDone,
}: {
  order: OrderRow;
  onDone: (msg: string) => void | Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const remaining = order.tickets.filter((t) => !t.refundedAt && !t.usedAt);
  if (order.status.toUpperCase() !== "PAID" || remaining.length === 0) {
    return null;
  }

  async function onCheckInAll() {
    const label =
      remaining.length === 1 ? "Отметить проход по билету?"
      : `Отметить проход сразу по всем оставшимся билетам (${remaining.length} шт.)?`;
    if (!window.confirm(`${label} Повторно отсканировать их будет нельзя.`)) {
      return;
    }
    setErr("");
    setBusy(true);
    try {
      await apiFetch<{ ok?: boolean; already?: boolean; markedCount?: number }>(
        `/api/admin/orders/${encodeURIComponent(order.id)}/check-in`,
        {
          method: "POST",
          body: JSON.stringify({ all: true }),
        },
      );
      await onDone(
        remaining.length === 1 ? "Проход по билету отмечен." : `Отмечен проход по всем билетам (${remaining.length} шт.).`,
      );
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: "0.45rem" }}>
      <button
        type="button"
        className={`btn btn-primary btn-compact ${busy ? "is-loading" : ""}`}
        disabled={busy}
        onClick={() => void onCheckInAll()}
      >
        {remaining.length === 1 ? "Клиент прошёл" : `Клиент прошёл (все ${remaining.length} шт.)`}
      </button>
      {err ? (
        <p className="admin-alert admin-alert--err admin-hint--tight" style={{ marginTop: "0.35rem" }}>
          {err}
        </p>
      ) : null}
    </div>
  );
}

function OrderModalBody({
  o,
  onFullRefundDone,
  onTicketRefunded,
  onTicketsCheckedIn,
  onPendingCancelled,
}: {
  o: OrderRow;
  onFullRefundDone: (kind: "ok" | "duplicate") => void;
  onTicketRefunded: () => void | Promise<void>;
  onTicketsCheckedIn: (msg: string) => void | Promise<void>;
  onPendingCancelled: () => void | Promise<void>;
}) {
  const [manualParent, setManualParent] = useState("");
  const st = o.status.toLowerCase();
  const pillClass =
    st === "paid" ? "paid"
    : st === "pending" ? "pending"
    : st === "failed" ? "failed"
    : st === "refunded" ? "refunded"
    : "cancelled";
  const visitP = visitPillForOrder(o.visitState);
  const seatLabels = orderSeatLabels(o);

  return (
    <div className="admin-detail">
      <div className="admin-detail__row">
        <span className="admin-detail__k">Статус</span>
        <span className="admin-order-row__pills">
          <span className={`pill ${pillClass}`}>{o.status}</span>
          {visitP ? <span className={`pill ${visitP.cls}`}>{visitP.label}</span> : null}
        </span>
      </div>
      {o.status.toUpperCase() === "PAID" ? (
        <div className="admin-detail__row">
          <span className="admin-detail__k">Проход</span>
          <div className="admin-detail__block">
            {o.visitState === "visited" && o.visitedAt ? (
              <div className="mono">Все билеты отмечены · {formatDisplayDateTime(o.visitedAt)}</div>
            ) : o.visitState === "partial" ? (
              <div>
                <span className="admin-muted-text">Отмечены не все билеты.</span>
                {o.tickets.some((t) => t.usedAt) ? (
                  <div className="mono admin-muted-text" style={{ marginTop: "0.25rem" }}>
                    Последняя отметка:{" "}
                    {(() => {
                      const times = o.tickets
                        .map((t) => t.usedAt)
                        .filter(Boolean)
                        .map((u) => formatDisplayDateTime(u as string)) as string[];
                      return times.length ? times.sort().at(-1) : "—";
                    })()}
                  </div>
                ) : null}
              </div>
            ) : o.visitState === "not_visited" ? (
              <span className="admin-muted-text">По билетам проход ещё не отмечен.</span>
            ) : (
              <span className="admin-muted-text">Нет действующих билетов (все возвращены).</span>
            )}
            <OrderCheckInAllButton order={o} onDone={onTicketsCheckedIn} />
          </div>
        </div>
      ) : o.status.toUpperCase() === "REFUNDED" ? (
        <div className="admin-detail__row">
          <span className="admin-detail__k">Проход</span>
          <span className="admin-muted-text">не действует — заказ возвращён</span>
        </div>
      ) : (
        <div className="admin-detail__row">
          <span className="admin-detail__k">Проход</span>
          <span className="admin-muted-text">доступен после оплаты (PAID)</span>
        </div>
      )}
      {seatLabels.length > 0 ? (
        <div className="admin-detail__row admin-detail__row--block">
          <span className="admin-detail__k">Места</span>
          <ul className="admin-detail-lines">
            {o.tickets.map((t, i) => {
              const seat = ticketSeatDisplay(t);
              if (!seat) return null;
              const prefix = o.tickets.length > 1 ? `#${i + 1} · ` : "";
              return (
                <li key={`seat-${t.id}`}>
                  <span className="mono">
                    {prefix}
                    {seat}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {(o.status.toUpperCase() === "PAID" || o.status.toUpperCase() === "REFUNDED") && o.tickets.length > 0 ? (
        <div className="admin-detail__row admin-detail__row--block">
          <span className="admin-detail__k">Билеты</span>
          <ul className="admin-detail-lines">
            {o.tickets.map((t, i) => {
              const prefix = o.tickets.length > 1 ? `#${i + 1} · ` : "";
              const seat = ticketSeatDisplay(t);
              const seatPart = seat ? `${seat} · ` : "";
              const tierPart =
                seat ? ""
                : t.tier ? `${isGatsbySlotKind(o.slot.kind) ? gatsbyTierLabel(t.tier) : tierTicketSingularRu(t.tier)} · `
                : "тип не указан · ";
              const scanPart = t.refundedAt ? `возврат ${formatDisplayDateTime(t.refundedAt)}`
              : t.usedAt ? `отмечен ${formatDisplayDateTime(t.usedAt)}`
              : "не отмечен";
              const cntPart = t.admissionCount > 1 ? ` · входов ×${t.admissionCount}` : "";
              return (
                <li key={t.id}>
                  <span className={`mono${t.tier || seat ? "" : " admin-muted-text"}`}>
                    {prefix}
                    {seatPart}
                    {tierPart}
                    {scanPart}
                    {cntPart}
                  </span>
                  {o.status.toUpperCase() === "PAID" && !t.refundedAt ? (
                    <div style={{ marginTop: "0.35rem" }}>
                      <a
                        href={`/api/tickets/${encodeURIComponent(t.publicToken)}/pdf`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-secondary btn-compact"
                      >
                        Скачать PDF билета
                      </a>
                      <span className="admin-muted-text" style={{ marginLeft: "0.5rem", fontSize: "12px" }}>
                        генерируется заново при каждом скачивании
                      </span>
                    </div>
                  ) : null}
                  {o.status.toUpperCase() === "PAID" && !t.refundedAt && !t.usedAt ? (
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: "0.5rem",
                        alignItems: "flex-start",
                        marginTop: "0.35rem",
                      }}
                    >
                      <OrderTicketRefundButton
                        order={o}
                        ticket={t}
                        manualParent={manualParent}
                        onDone={onTicketRefunded}
                      />
                      <OrderTicketCheckInButton
                        order={o}
                        ticket={t}
                        onDone={onTicketsCheckedIn}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <OrderSendTicketsPanel order={o} />
      <div className="admin-detail__row">
        <span className="admin-detail__k">Сумма</span>
        <span className="mono">{formatMinorUnits(o.amountCents, o.currency)}</span>
      </div>
      {o.refundedCents > 0 && o.status.toUpperCase() === "PAID" ? (
        <div className="admin-detail__row">
          <span className="admin-detail__k">Уже возвращено</span>
          <span className="mono">{formatMinorUnits(o.refundedCents, o.currency)}</span>
        </div>
      ) : null}
      {o.discountCents > 0 ? (
        <>
          <div className="admin-detail__row">
            <span className="admin-detail__k">До скидки</span>
            <span className="mono">{formatMinorUnits(o.subtotalCents, o.currency)}</span>
          </div>
          <div className="admin-detail__row">
            <span className="admin-detail__k">Скидка</span>
            <span className="mono">−{formatMinorUnits(o.discountCents, o.currency)}</span>
          </div>
        </>
      ) : null}
      {o.complimentary ? (
        <div className="admin-detail__row">
          <span className="admin-detail__k">Тип</span>
          <span>Пригласительный</span>
        </div>
      ) : null}
      {o.promoCode ? (
        <div className="admin-detail__row">
          <span className="admin-detail__k">Промокод</span>
          <span className="mono">{o.promoCode}</span>
        </div>
      ) : null}
      <div className="admin-detail__row">
        <span className="admin-detail__k">Создан</span>
        <span className="mono">{formatDisplayDateTime(o.createdAt)}</span>
      </div>
      <div className="admin-detail__row">
        <span className="admin-detail__k">Оплачен</span>
        <span className="mono">{formatDisplayDateTime(o.paidAt)}</span>
      </div>
      {o.refundedAt ? (
        <div className="admin-detail__row">
          <span className="admin-detail__k">Возврат</span>
          <span className="mono">{formatDisplayDateTime(o.refundedAt)}</span>
        </div>
      ) : null}
      <OrderCancelPendingPanel order={o} onDone={onPendingCancelled} />
      <OrderBepaidRefundPanel
        order={o}
        manualParent={manualParent}
        setManualParent={setManualParent}
        onDone={onFullRefundDone}
      />
      <div className="admin-detail__row admin-detail__row--block">
        <span className="admin-detail__k">Заказ</span>
        <code className="admin-detail__code">{o.id}</code>
      </div>
      <div className="admin-detail__row admin-detail__row--block">
        <span className="admin-detail__k">Клиент</span>
        <div className="admin-detail__block">
          <div>{o.customer.name}</div>
          <div className="mono">{o.customer.email}</div>
          <div className="mono">{o.customer.phone}</div>
        </div>
      </div>
      <div className="admin-detail__row admin-detail__row--block">
        <span className="admin-detail__k">Сеанс</span>
        <div className="admin-detail__block">
          <div>{o.slot.title}</div>
          <div className="mono">{formatDisplayDateTime(o.slot.startsAt)}</div>
          <div>
            {slotSalesChannelLabel(o.slot.kind)}
            {storefrontPageHref(o.slot.kind) ?
              <>
                {" · "}
                <a href={storefrontPageHref(o.slot.kind)!} target="_blank" rel="noreferrer">
                  витрина
                </a>
              </>
            : null}
          </div>
          <div className="mono admin-muted-text">slotId: {o.slot.id}</div>
        </div>
      </div>
      <div className="admin-detail__row admin-detail__row--block">
        <span className="admin-detail__k">Состав</span>
        <ul className="admin-detail-lines">
          {o.lines.map((l, i) => (
            <li key={i}>
              <span className="mono">{tierRu(l.tier, o.slot.kind)}</span> ×{l.quantity} ·{" "}
              {formatMinorUnits(l.unitPriceCents, o.currency)} за ед.
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default function AdminDashboard() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [loginErr, setLoginErr] = useState("");
  const [adminSecretInput, setAdminSecretInput] = useState("");

  const [tab, setTab] = useState<TabId>("orders");
  const [modal, setModal] = useState<AdminModal>({ type: "none" });
  const [showInactive, setShowInactive] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [infoMsg, setInfoMsg] = useState("");
  const [slotsData, setSlotsData] = useState<SlotsResponse | null>(null);
  const [ordersData, setOrdersData] = useState<OrdersResponse | null>(null);
  const [orderPayFilter, setOrderPayFilter] = useState<OrderPayFilter>("all");
  const [orderVisitFilter, setOrderVisitFilter] = useState<OrderVisitFilter>("all");
  const [orderEventKindFilter, setOrderEventKindFilter] = useState<string>("all");
  const [orderEventDateFilter, setOrderEventDateFilter] = useState<string>("all");
  const [promosData, setPromosData] = useState<PromoRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedDate, setSelectedDate] = useState(todayDateKey);
  const [scheduleKindFilter, setScheduleKindFilter] = useState<ScheduleKindFilter>("all");
  const [statsVisitFilter, setStatsVisitFilter] = useState<CheckInStatsStatus>("all");
  const [statsKindFilter, setStatsKindFilter] = useState<ScheduleKindFilter>("all");
  const [statsDateBy, setStatsDateBy] = useState<"slot" | "purchase">("slot");
  const [statsPeriod, setStatsPeriod] = useState<StatsPeriod>("day");
  const [statsFrom, setStatsFrom] = useState(() => shiftDateKey(todayDateKey(), -6));
  const [statsTo, setStatsTo] = useState(todayDateKey);
  const [statsSlotId, setStatsSlotId] = useState("");
  const [checkInStats, setCheckInStats] = useState<CheckInStatsResponse | null>(null);
  const [salesStats, setSalesStats] = useState<SalesStatsResponse | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [openSalesGroups, setOpenSalesGroups] = useState<Set<string>>(() => new Set());
  const [openStatsSalesDays, setOpenStatsSalesDays] = useState<Set<string>>(() => new Set());
  const [openStatsCheckInDays, setOpenStatsCheckInDays] = useState<Set<string>>(() => new Set());
  const slotsRequestRef = useRef<Promise<SlotsResponse | null> | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch("/api/admin/session", { credentials: "include" });
        if (!cancelled) setAuthed(r.ok);
      } catch {
        if (!cancelled) setAuthed(false);
      } finally {
        if (!cancelled) setAuthChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (authChecked && !authed) setAdminSecretInput(readStoredAdminSecret());
  }, [authChecked, authed]);

  useEffect(() => {
    if (
      orderPayFilter === "pending" ||
      orderPayFilter === "refunded" ||
      orderPayFilter === "failed"
    ) {
      setOrderVisitFilter("all");
    }
  }, [orderPayFilter]);

  const loadSlots = useCallback(
    async (options: { inactive?: boolean } = {}) => {
      const all = options.inactive ?? showInactive;
      setErrMsg("");
      setLoading(true);
      const request = (async (): Promise<SlotsResponse | null> => {
        try {
          const q = all ? "?active=all" : "";
          const data = await apiFetch<SlotsResponse>(`/api/admin/slots${q}`);
          setSlotsData(data);
          return data;
        } catch (e: unknown) {
          setErrMsg(e instanceof Error ? e.message : String(e));
          setSlotsData(null);
          return null;
        } finally {
          setLoading(false);
        }
      })();
      slotsRequestRef.current = request;
      void request.finally(() => {
        if (slotsRequestRef.current === request) slotsRequestRef.current = null;
      });
      return request;
    },
    [showInactive],
  );

  const slotsReady = useCallback(async (): Promise<SlotRow[] | null> => {
    const pending = slotsRequestRef.current;
    if (pending) {
      const data = await pending;
      return data?.slots ?? null;
    }
    if (slotsData) return slotsData.slots;
    const data = await loadSlots();
    return data?.slots ?? null;
  }, [slotsData, loadSlots]);

  async function openGardensSales(dateKey: string, timeKey: string) {
    const slots = await slotsReady();
    if (!slots) return;
    const slot = findAdminSlot(slots, GARDENS_OF_DREAMS_SLOT_KIND, dateKey, timeKey);
    if (!slot) {
      setErrMsg(
        `Сеанс «Сады сновидений» на ${formatDateKeyShort(dateKey)} не найден. Нажмите «Обновить» в сеансах.`,
      );
      return;
    }
    setErrMsg("");
    setSelectedDate(slot.dateKey);
    setModal({ type: "gardens-seat-sales", slot });
  }

  async function openVivaldiHall(
    dateKey: string,
    mode: "invite" | "sale",
    kind: string = VIVALDI_CONCERT_SLOT_KIND,
  ) {
    const slots = await slotsReady();
    if (!slots) return;
    const slot = findAdminSlot(slots, kind, dateKey);
    if (!slot) {
      setErrMsg(
        `Сеанс «${slotSalesChannelLabel(kind)}» на ${formatDateKeyShort(dateKey)} не найден. Нажмите «Обновить» в сеансах.`,
      );
      return;
    }
    setErrMsg("");
    setSelectedDate(slot.dateKey);
    setModal({ type: "vivaldi-seats", slot, mode });
  }

  const loadOrders = useCallback(async () => {
    setErrMsg("");
    setLoading(true);
    try {
      const q = new URLSearchParams({ limit: "2000" });
      if (orderEventKindFilter !== "all") q.set("kind", orderEventKindFilter);
      if (orderEventDateFilter !== "all") q.set("date", orderEventDateFilter);
      const data = await apiFetch<OrdersResponse>(`/api/admin/orders?${q}`);
      setOrdersData(data);
    } catch (e: unknown) {
      setErrMsg(e instanceof Error ? e.message : String(e));
      setOrdersData(null);
    } finally {
      setLoading(false);
    }
  }, [orderEventKindFilter, orderEventDateFilter]);

  const loadPromos = useCallback(async () => {
    setErrMsg("");
    setLoading(true);
    try {
      const data = await apiFetch<PromoRow[]>("/api/admin/promo-codes");
      setPromosData(data);
    } catch (e: unknown) {
      setErrMsg(e instanceof Error ? e.message : String(e));
      setPromosData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authChecked || !authed) return;
    void loadOrders();
  }, [authChecked, authed, loadOrders]);

  const statsQueryRange = useMemo(() => {
    if (statsPeriod === "week") {
      const to = todayDateKey();
      return { from: shiftDateKey(to, -6), to };
    }
    if (statsPeriod === "custom") {
      if (!statsFrom || !statsTo) return null;
      if (statsFrom <= statsTo) return { from: statsFrom, to: statsTo };
      return { from: statsTo, to: statsFrom };
    }
    if (statsPeriod === "storefront") {
      if (statsKindFilter === "all" || !slotsData) return null;
      const slots = slotsData.slots.filter((s) => s.kind === statsKindFilter);
      if (slots.length === 0) return null;
      let from = slots[0]!.dateKey;
      let to = from;
      for (const slot of slots) {
        if (slot.dateKey < from) from = slot.dateKey;
        if (slot.dateKey > to) to = slot.dateKey;
      }
      return { from, to };
    }
    if (!selectedDate) return null;
    return { from: selectedDate, to: selectedDate };
  }, [statsPeriod, statsFrom, statsTo, selectedDate, slotsData, statsKindFilter]);

  const statsRangeIsSingleDay = statsQueryRange != null && statsQueryRange.from === statsQueryRange.to;

  const loadDayStats = useCallback(async () => {
    if (!statsQueryRange) return;
    const span = dateKeyDayIndex(statsQueryRange.to) - dateKeyDayIndex(statsQueryRange.from) + 1;
    if (span > STATS_RANGE_MAX_DAYS) {
      setErrMsg("Период не длиннее 366 дней");
      setCheckInStats(null);
      setSalesStats(null);
      return;
    }
    setErrMsg("");
    setStatsLoading(true);
    try {
      const baseQ = new URLSearchParams(
        statsQueryRange.from === statsQueryRange.to ?
          { date: statsQueryRange.from }
        : { from: statsQueryRange.from, to: statsQueryRange.to },
      );
      if (statsKindFilter !== "all") baseQ.set("kind", statsKindFilter);
      if (statsSlotId) baseQ.set("slotId", statsSlotId);
      const checkInQ = new URLSearchParams(baseQ);
      checkInQ.set("status", statsVisitFilter);
      const salesQ = new URLSearchParams(baseQ);
      if (statsDateBy === "purchase") salesQ.set("dateBy", "purchase");
      const [checkIn, sales] = await Promise.all([
        apiFetch<CheckInStatsResponse>(`/api/admin/stats/check-in?${checkInQ}`),
        apiFetch<SalesStatsResponse>(`/api/admin/stats/sales?${salesQ}`),
      ]);
      setCheckInStats(checkIn);
      setSalesStats(sales);
    } catch (e: unknown) {
      setErrMsg(e instanceof Error ? e.message : String(e));
      setCheckInStats(null);
      setSalesStats(null);
    } finally {
      setStatsLoading(false);
    }
  }, [statsQueryRange, statsKindFilter, statsSlotId, statsVisitFilter, statsDateBy]);

  const statsViewKind = useMemo(() => {
    if (statsSlotId && slotsData) {
      const slot = slotsData.slots.find((s) => s.id === statsSlotId);
      if (slot) return slot.kind;
    }
    return statsKindFilter === "all" ? null : statsKindFilter;
  }, [statsSlotId, slotsData, statsKindFilter]);
  const gatsbyStatsView = isGatsbySlotKind(statsViewKind);

  const salesReport = useMemo(
    () =>
      salesStats ?
        salesStats.report ?? salesReportFromSold(salesStats.sold, statsViewKind)
      : null,
    [salesStats, statsViewKind],
  );

  const salesReportTree = useMemo(
    () => (salesReport ? groupSalesReportRows(salesReport.rows) : []),
    [salesReport],
  );

  const toggleSalesGroup = useCallback((key: string) => {
    setOpenSalesGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const salesByDay = useMemo(() => {
    if (!salesStats) return [];
    const map = new Map<
      string,
      {
        dateKey: string;
        label: string;
        rows: SalesStatsBySlot[];
        adult: number;
        child: number;
        concession: number;
        group: number;
        total: number;
      }
    >();
    for (const row of salesStats.bySlot) {
      const key = row.dateKey ?? "";
      let entry = map.get(key);
      if (!entry) {
        entry = {
          dateKey: key,
          label: key ? formatDateKeyShort(key) : "Без даты",
          rows: [],
          adult: 0,
          child: 0,
          concession: 0,
          group: 0,
          total: 0,
        };
        map.set(key, entry);
      }
      entry.rows.push(row);
      entry.adult += row.adult;
      entry.child += row.child;
      entry.concession += row.concession;
      entry.group += row.group ?? 0;
      entry.total += row.total;
    }
    return [...map.values()];
  }, [salesStats]);

  const checkInByDay = useMemo(() => {
    if (!checkInStats) return [];
    const map = new Map<
      string,
      {
        dateKey: string;
        label: string;
        rows: CheckInStatsBySlot[];
        peopleTotal: number;
        peopleCheckedIn: number;
        peopleNotCheckedIn: number;
      }
    >();
    for (const row of checkInStats.bySlot) {
      const key = row.dateKey ?? "";
      let entry = map.get(key);
      if (!entry) {
        entry = {
          dateKey: key,
          label: key ? formatDateKeyShort(key) : "Без даты",
          rows: [],
          peopleTotal: 0,
          peopleCheckedIn: 0,
          peopleNotCheckedIn: 0,
        };
        map.set(key, entry);
      }
      entry.rows.push(row);
      entry.peopleTotal += row.peopleTotal;
      entry.peopleCheckedIn += row.peopleCheckedIn;
      entry.peopleNotCheckedIn += row.peopleNotCheckedIn;
    }
    return [...map.values()];
  }, [checkInStats]);

  const statsSessionsCount = useMemo(() => {
    const ids = new Set<string>();
    for (const r of salesStats?.bySlot ?? []) ids.add(r.slotId);
    for (const r of checkInStats?.bySlot ?? []) ids.add(r.slotId);
    return ids.size;
  }, [salesStats, checkInStats]);

  const toggleStatsSalesDay = useCallback((key: string) => {
    setOpenStatsSalesDays((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleStatsCheckInDay = useCallback((key: string) => {
    setOpenStatsCheckInDays((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  useEffect(() => {
    const isStats = tab === "stats" || tab === "stats-sessions";
    if (!authed || (tab !== "schedule" && !isStats)) return;
    // В статистике нужны и выключенные сеансы, иначе «все дни витрины» обрежет период.
    void loadSlots(isStats ? { inactive: true } : {});
  }, [authed, tab, loadSlots]);

  useEffect(() => {
    if (!authed || (tab !== "stats" && tab !== "stats-sessions")) return;
    void loadDayStats();
  }, [authed, tab, loadDayStats]);

  useEffect(() => {
    if (!authed || (tab !== "stats" && tab !== "stats-sessions")) return;
    const id = window.setInterval(() => void loadDayStats(), 20_000);
    return () => window.clearInterval(id);
  }, [authed, tab, loadDayStats]);

  useEffect(() => {
    if (!authed || tab !== "promos") return;
    void loadPromos();
  }, [authed, tab, loadPromos]);

  async function onLogin(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoginErr("");
    const secret = adminSecretInput.trim();
    if (!secret) {
      setLoginErr("Введите секрет");
      return;
    }
    try {
      const r = await fetch("/api/admin/login", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ secret }),
      });
      const text = await r.text();
      if (!r.ok) {
        let msg = text;
        try {
          const j = JSON.parse(text) as { message?: string };
          if (j.message) msg = j.message;
        } catch {
          /* ignore */
        }
        throw new Error(msg || `HTTP ${r.status}`);
      }
      writeStoredAdminSecret(secret);
      setAuthed(true);
    } catch (err: unknown) {
      setLoginErr(err instanceof Error ? err.message : String(err));
    }
  }

  async function logout() {
    await fetch("/api/admin/logout", { method: "POST", credentials: "include" });
    setAuthed(false);
    setSlotsData(null);
    setOrdersData(null);
    setPromosData(null);
    setErrMsg("");
  }

  async function onCreatePromo(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const code = String(fd.get("code") ?? "").trim();
    const discountKind = String(fd.get("discountKind") ?? "PERCENT") as "PERCENT" | "FIXED_CENTS";
    let discountValue: number;
    if (discountKind === "PERCENT") {
      discountValue = Number.parseInt(String(fd.get("discountPercent") ?? ""), 10);
    } else {
      discountValue = parseMajorUnitsToMinor(String(fd.get("discountFixedMajor") ?? "0"));
    }
    const maxUsesRaw = String(fd.get("maxUses") ?? "").trim();
    const maxUses =
      maxUsesRaw === "" || !Number.isFinite(Number.parseInt(maxUsesRaw, 10)) ?
        null
      : Number.parseInt(maxUsesRaw, 10);
    const validFromLocal = String(fd.get("validFrom") ?? "").trim();
    const validUntilLocal = String(fd.get("validUntil") ?? "").trim();
    const activeEl = form.elements.namedItem("active");
    const active = activeEl instanceof HTMLInputElement ? activeEl.checked : true;
    const slotKindRaw = String(fd.get("slotKind") ?? "").trim();
    const slotKind =
      slotKindRaw === "" ? null
      : SLOT_KIND_CHOICES.includes(slotKindRaw as (typeof SLOT_KIND_CHOICES)[number]) ?
        slotKindRaw
      : null;
    const body = {
      code,
      discountKind,
      discountValue,
      slotKind,
      maxUses,
      validFrom: validFromLocal ? new Date(validFromLocal).toISOString() : null,
      validUntil: validUntilLocal ? new Date(validUntilLocal).toISOString() : null,
      active,
    };
    setErrMsg("");
    setInfoMsg("");
    setLoading(true);
    try {
      await apiFetch("/api/admin/promo-codes", { method: "POST", body: JSON.stringify(body) });
      form.reset();
      setModal({ type: "none" });
      setInfoMsg("Промокод создан.");
      await loadPromos();
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function onPatchPromo(e: React.FormEvent<HTMLFormElement>, promoId: string) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const code = String(fd.get("code") ?? "").trim();
    const discountKind = String(fd.get("discountKind") ?? "PERCENT") as "PERCENT" | "FIXED_CENTS";
    let discountValue: number;
    if (discountKind === "PERCENT") {
      discountValue = Number.parseInt(String(fd.get("discountPercent") ?? ""), 10);
    } else {
      discountValue = parseMajorUnitsToMinor(String(fd.get("discountFixedMajor") ?? "0"));
    }
    const maxUsesRaw = String(fd.get("maxUses") ?? "").trim();
    const maxUses =
      maxUsesRaw === "" || !Number.isFinite(Number.parseInt(maxUsesRaw, 10)) ?
        null
      : Number.parseInt(maxUsesRaw, 10);
    const validFromLocal = String(fd.get("validFrom") ?? "").trim();
    const validUntilLocal = String(fd.get("validUntil") ?? "").trim();
    const activeEl = form.elements.namedItem("active");
    const active = activeEl instanceof HTMLInputElement ? activeEl.checked : true;
    const slotKindRaw = String(fd.get("slotKind") ?? "").trim();
    const slotKind =
      slotKindRaw === "" ? null
      : SLOT_KIND_CHOICES.includes(slotKindRaw as (typeof SLOT_KIND_CHOICES)[number]) ?
        slotKindRaw
      : null;
    const patch = {
      code,
      discountKind,
      discountValue,
      slotKind,
      maxUses,
      validFrom: validFromLocal ? new Date(validFromLocal).toISOString() : null,
      validUntil: validUntilLocal ? new Date(validUntilLocal).toISOString() : null,
      active,
    };
    setErrMsg("");
    setInfoMsg("");
    setLoading(true);
    try {
      await apiFetch(`/api/admin/promo-codes/${encodeURIComponent(promoId)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setModal({ type: "none" });
      setInfoMsg("Промокод сохранён.");
      await loadPromos();
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function onNewSlot(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const title = String(fd.get("title") || "");
    const startsLocal = String(fd.get("startsAt") || "");
    const capRaw = String(fd.get("capacity") || "").trim();
    const currency = String(fd.get("currency") || "BYN").trim() || "BYN";
    const kind = String(fd.get("kind") || NEBO_REKA_SLOT_KIND).trim().toUpperCase() || NEBO_REKA_SLOT_KIND;
    const pa =
      parseOptionalMajorUnitsToMinor(String(fd.get("priceAdultCents") ?? "")) ??
      parseMajorUnitsToMinor("58");
    const pc =
      parseOptionalMajorUnitsToMinor(String(fd.get("priceChildCents") ?? "")) ??
      parseMajorUnitsToMinor("30");
    const pco =
      parseOptionalMajorUnitsToMinor(String(fd.get("priceConcessionCents") ?? "")) ??
      parseMajorUnitsToMinor("30");
    const priceCents = pa;
    if (!startsLocal) return;
    const startsUtc = wallDatetimeLocalInputToUtc(startsLocal, getExhibitionTimezone());
    if (!startsUtc) {
      setErrMsg("Некорректные дата и время сеанса.");
      return;
    }
    const startsAt = startsUtc.toISOString();
    const body: Record<string, unknown> = {
      kind,
      title,
      startsAt,
      priceCents,
      currency,
      priceAdultCents: pa,
      priceChildCents: pc,
      priceConcessionCents: pco,
    };
    if (capRaw) body.capacity = Number.parseInt(capRaw, 10);
    setErrMsg("");
    setLoading(true);
    try {
      await apiFetch("/api/admin/slots", { method: "POST", body: JSON.stringify(body) });
      form.reset();
      setModal({ type: "none" });
      await loadSlots();
      setTab("schedule");
      const d = new Date(startsLocal);
      const p = (n: number) => String(n).padStart(2, "0");
      setSelectedDate(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function onNewNightSlot(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const date = String(fd.get("nightDate") ?? "").trim();
    const from = String(fd.get("nightFrom") ?? "").trim();
    const to = String(fd.get("nightTo") ?? "").trim();
    const capRaw = String(fd.get("nightCapacity") ?? "").trim();
    const currency = String(fd.get("nightCurrency") ?? "BYN").trim() || "BYN";
    const standardPrice = parseMajorUnitsToMinor(String(fd.get("nightPriceMajor") ?? "0"));

    if (!date || !from || !to) {
      setErrMsg("Укажите дату и диапазон времени для Night of Museums.");
      return;
    }
    if (!/^\d{2}:\d{2}$/.test(from) || !/^\d{2}:\d{2}$/.test(to)) {
      setErrMsg("Укажите время «с» и «по» в формате ЧЧ:ММ.");
      return;
    }
    if (!isValidNightOfMuseumsTimeRange(from, to)) {
      setErrMsg("Время начала и конца не должны совпадать. До полуночи следующего дня укажите конец как 00:00 (например 21:00–00:00).");
      return;
    }
    if (standardPrice < 0) {
      setErrMsg("Цена не может быть отрицательной.");
      return;
    }

    const tz = getExhibitionTimezone();
    const startsUtc = wallDateAndTimeToUtc(date, from, tz);
    if (!startsUtc) {
      setErrMsg("Некорректные дата и время сеанса.");
      return;
    }
    const startsAt = startsUtc.toISOString();
    const title = `Night of Museums ${from}-${to}`;
    const body: Record<string, unknown> = {
      kind: NIGHT_OF_MUSEUMS_SLOT_KIND,
      title,
      startsAt,
      priceCents: standardPrice,
      priceAdultCents: standardPrice,
      priceChildCents: standardPrice,
      priceConcessionCents: standardPrice,
      currency,
      active: true,
    };
    if (capRaw) body.capacity = Number.parseInt(capRaw, 10);

    setErrMsg("");
    setInfoMsg("");
    setLoading(true);
    try {
      await apiFetch("/api/admin/slots", { method: "POST", body: JSON.stringify(body) });
      setModal({ type: "none" });
      form.reset();
      setInfoMsg(`Сеанс Night of Museums создан: ${date}, ${from}-${to}.`);
      await loadSlots();
      setTab("schedule");
      setSelectedDate(date);
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function onNewBelyeNochiSlot(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const date = String(fd.get("belyeDate") ?? "").trim();
    const from = String(fd.get("belyeFrom") ?? "").trim();
    const to = String(fd.get("belyeTo") ?? "").trim();
    const currency = String(fd.get("belyeCurrency") ?? "BYN").trim() || "BYN";
    const capRaw = String(fd.get("belyeCapacity") ?? "").trim();
    const priceMajor = Number(String(fd.get("belyePriceMajor") ?? "").replace(",", "."));
    if (!date || !from || !to) {
      setErrMsg("Укажите дату и диапазон времени.");
      return;
    }
    const standardPrice = Math.round(priceMajor * 100);
    if (!Number.isFinite(standardPrice) || standardPrice < 0) {
      setErrMsg("Цена не может быть отрицательной.");
      return;
    }

    const tz = getExhibitionTimezone();
    const startsUtc = wallDateAndTimeToUtc(date, from, tz);
    if (!startsUtc) {
      setErrMsg("Некорректные дата и время сеанса.");
      return;
    }
    const startsAt = startsUtc.toISOString();
    const title = `Белые ночи 18+ ${from}-${to}`;
    const body: Record<string, unknown> = {
      kind: BELYE_NOCHI_18_SLOT_KIND,
      title,
      startsAt,
      priceCents: standardPrice,
      priceAdultCents: standardPrice,
      priceChildCents: standardPrice,
      priceConcessionCents: standardPrice,
      currency,
      active: true,
    };
    if (capRaw) body.capacity = Number.parseInt(capRaw, 10);

    setErrMsg("");
    setInfoMsg("");
    setLoading(true);
    try {
      await apiFetch("/api/admin/slots", { method: "POST", body: JSON.stringify(body) });
      setModal({ type: "none" });
      form.reset();
      setInfoMsg(`Сеанс «Белые ночи 18+» создан: ${date}, ${from}-${to}.`);
      await loadSlots();
      setTab("schedule");
      setSelectedDate(date);
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function downloadCustomersCsv() {
    setErrMsg("");
    setInfoMsg("");
    try {
      const r = await fetch("/api/admin/customers/export", { credentials: "include" });
      if (!r.ok) {
        const t = await r.text();
        throw new Error(t.slice(0, 400) || `HTTP ${r.status}`);
      }
      const blob = await r.blob();
      const cd = r.headers.get("Content-Disposition");
      let filename = "customers-export.csv";
      const m = /filename="([^"]+)"/.exec(cd ?? "");
      if (m?.[1]) filename = m[1];
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setInfoMsg("CSV с покупателями сохранён.");
    } catch (e: unknown) {
      setErrMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function deleteSlot(id: string) {
    if (!window.confirm("Удалить этот сеанс? Доступно только если нет ни одного заказа.")) {
      return;
    }
    setErrMsg("");
    setInfoMsg("");
    setLoading(true);
    try {
      await apiFetch(`/api/admin/slots/${encodeURIComponent(id)}`, { method: "DELETE" });
      await loadSlots();
      setModal((m) => (m.type === "slot-edit" && m.slot.id === id ? { type: "none" } : m));
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function onBulkDay(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!slotsData) return;
    const form = e.currentTarget;
    const fd = new FormData(form);
    const firstHour = Number.parseInt(String(fd.get("bulkFirstHour") ?? "10"), 10);
    const lastHour = Number.parseInt(String(fd.get("bulkLastHour") ?? "19"), 10);
    const title = String(fd.get("bulkTitle") ?? "").trim();
    const kind =
      String(fd.get("bulkKind") ?? NEBO_REKA_SLOT_KIND).trim().toUpperCase() || NEBO_REKA_SLOT_KIND;
    const currency = String(fd.get("bulkCurrency") ?? "BYN").trim() || "BYN";
    const capRaw = String(fd.get("bulkCapacity") ?? "").trim();
    const skipExisting = (fd.get("bulkSkipExisting") as string | null) === "on";
    const pa =
      parseOptionalMajorUnitsToMinor(String(fd.get("bulkPriceAdultCents") ?? "")) ??
      parseMajorUnitsToMinor("58");
    const pc =
      parseOptionalMajorUnitsToMinor(String(fd.get("bulkPriceChildCents") ?? "")) ??
      parseMajorUnitsToMinor("30");
    const pco =
      parseOptionalMajorUnitsToMinor(String(fd.get("bulkPriceConcessionCents") ?? "")) ??
      parseMajorUnitsToMinor("30");
    const priceCents = pa;

    if (!title) {
      setErrMsg("Укажите название сеанса.");
      return;
    }
    const bulkDate = String(fd.get("bulkDate") ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bulkDate)) {
      setErrMsg("Укажите дату в формате ГГГГ-ММ-ДД.");
      return;
    }
    if (
      !Number.isFinite(firstHour) ||
      !Number.isFinite(lastHour) ||
      firstHour < 0 ||
      firstHour > 23 ||
      lastHour < 0 ||
      lastHour > 23 ||
      firstHour > lastHour
    ) {
      setErrMsg("Проверьте часы: с и по (0–23), с ≤ по.");
      return;
    }

    const body: Record<string, unknown> = {
      kind,
      date: bulkDate,
      firstHour,
      lastHour,
      title,
      priceCents: priceCents >= 0 ? priceCents : 0,
      currency,
      skipExisting,
    };
    if (capRaw) body.capacity = Number.parseInt(capRaw, 10);
    body.priceAdultCents = pa;
    body.priceChildCents = pc;
    body.priceConcessionCents = pco;

    setErrMsg("");
    setInfoMsg("");
    setLoading(true);
    try {
      const res = await apiFetch<{ created: number; skipped: number }>(
        "/api/admin/slots/bulk-day",
        { method: "POST", body: JSON.stringify(body) },
      );
      setInfoMsg(
        `Создано сеансов: ${res.created}. Пропущено (уже были на это время): ${res.skipped}. Дата: ${bulkDate}. Часовой пояс: ${slotsData.timezone}.`,
      );
      setSelectedDate(bulkDate);
      setModal({ type: "none" });
      form.reset();
      await loadSlots();
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function saveSlotFromForm(e: React.FormEvent<HTMLFormElement>, slotId: string) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const slot = slotsData?.slots.find((x) => x.id === slotId);
    const title = String(fd.get("title") ?? "");
    const kind = String(fd.get("kind") ?? "").trim().toUpperCase();
    const timePart = String(fd.get("slotTime") ?? "");
    const dateFromForm = String(fd.get("slotDate") ?? "").trim();
    const datePart =
      dateFromForm || (slot ? (isoToDatetimeLocal(slot.startsAt).split("T")[0] ?? "") : "");
    const capRaw = String(fd.get("capacity") ?? "").trim();
    const activeEl = form.elements.namedItem("active");
    const active = activeEl instanceof HTMLInputElement ? activeEl.checked : true;
    const registrationEl = form.elements.namedItem("registrationOpen");
    const registrationOpen = registrationEl instanceof HTMLInputElement ? registrationEl.checked : true;
    const salesEl = form.elements.namedItem("salesOpen");
    const salesOpen = salesEl instanceof HTMLInputElement ? salesEl.checked : true;
    const priceAdultCents = parseOptionalMajorUnitsToMinor(String(fd.get("priceAdultCents") ?? ""));
    const priceChildCents = parseOptionalMajorUnitsToMinor(String(fd.get("priceChildCents") ?? ""));
    const priceConcessionCents = parseOptionalMajorUnitsToMinor(
      String(fd.get("priceConcessionCents") ?? ""),
    );
    const priceCents = priceAdultCents ?? (slot ? (slot.priceAdultCents ?? slot.priceCents) : 0);
    setErrMsg("");
    setInfoMsg("");
    setLoading(true);
    try {
      const patch: Record<string, unknown> = {
        kind,
        title: title.trim(),
        active,
        registrationOpen,
        ...(slot?.kind === DOM_ROZHDESTVA_SLOT_KIND ? { salesOpen } : {}),
        priceCents: priceCents >= 0 ? priceCents : 0,
        priceAdultCents,
        priceChildCents,
        priceConcessionCents,
      };
      if (datePart && timePart) {
        const startsUtc = wallDateAndTimeToUtc(datePart, timePart, getExhibitionTimezone());
        if (!startsUtc) {
          setErrMsg("Некорректные дата и время сеанса.");
          setLoading(false);
          return;
        }
        patch.startsAt = startsUtc.toISOString();
      }
      patch.capacity = capRaw === "" ? null : Number.parseInt(capRaw, 10);
      const ticketproEl = form.elements.namedItem("ticketproEventId");
      if (ticketproEl instanceof HTMLInputElement) {
        patch.ticketproEventId = ticketproEl.value.trim() || null;
      }
      await apiFetch(`/api/admin/slots/${encodeURIComponent(slotId)}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      await loadSlots();
      setInfoMsg("Сеанс сохранён.");
      setModal({ type: "none" });
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  const activeOrders = useMemo(
    () => ordersData?.orders.filter((o) => isActiveOrderStatus(o.status)) ?? [],
    [ordersData],
  );

  /** Активные заявки или неудачные — в зависимости от фильтра оплаты (по умолчанию только активные). */
  const ordersListPool = useMemo(() => {
    if (!ordersData) return [];
    if (orderPayFilter === "failed") {
      return ordersData.orders.filter((o) => isUnsuccessfulOrderStatus(o.status));
    }
    return ordersData.orders.filter((o) => isActiveOrderStatus(o.status));
  }, [ordersData, orderPayFilter]);

  const filteredOrders = useMemo(
    () => ordersListPool.filter((o) => orderMatchesFilters(o, orderPayFilter, orderVisitFilter)),
    [ordersListPool, orderPayFilter, orderVisitFilter],
  );

  const filteredTicketCount = useMemo(
    () => filteredOrders.reduce((sum, o) => sum + orderActiveTicketCount(o), 0),
    [filteredOrders],
  );

  /** События с хотя бы одной заявкой (из facets API — не обрезаются лимитом списка). */
  const orderEventKindOptions = useMemo(() => {
    const kinds = ordersData?.facets?.kinds ?? [];
    return [...kinds].sort((a, b) =>
      slotSalesChannelLabel(a).localeCompare(slotSalesChannelLabel(b), "ru"),
    );
  }, [ordersData]);

  /** Даты сеансов с заявками (с учётом выбранного события на сервере). */
  const orderEventDateOptions = useMemo(() => ordersData?.facets?.dates ?? [], [ordersData]);

  const slotsForSelectedDate = useMemo(() => {
    if (!slotsData) return [];
    return slotsData.slots
      .filter((s) => s.dateKey === selectedDate)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }, [slotsData, selectedDate]);

  const slotsForSelectedDateVisible = useMemo(() => {
    if (scheduleKindFilter === "all") return slotsForSelectedDate;
    return slotsForSelectedDate.filter((s) => s.kind === scheduleKindFilter);
  }, [slotsForSelectedDate, scheduleKindFilter]);

  /** Сеансы выбранного периода (или все сеансы события в режиме «по дате покупки»). */
  const statsSlotOptions = useMemo(() => {
    if (!slotsData || !statsQueryRange) return [];
    return slotsData.slots
      .filter(
        (s) =>
          statsDateBy === "purchase" ||
          (s.dateKey >= statsQueryRange.from && s.dateKey <= statsQueryRange.to),
      )
      .filter((s) => statsKindFilter === "all" || s.kind === statsKindFilter)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  }, [slotsData, statsQueryRange, statsKindFilter, statsDateBy]);

  useEffect(() => {
    if (!statsSlotId || !slotsData) return;
    const ok = statsSlotOptions.some((s) => s.id === statsSlotId);
    if (!ok) setStatsSlotId("");
  }, [slotsData, statsSlotOptions, statsSlotId]);

  function statsCountForSlotRow(row: CheckInStatsBySlot): number {
    if (statsVisitFilter === "checked_in") return row.peopleCheckedIn;
    if (statsVisitFilter === "not_checked_in") return row.peopleNotCheckedIn;
    return row.peopleTotal;
  }

  function statsKpiLabel(): string {
    if (statsVisitFilter === "checked_in") return "Человек прошло (отмечено на входе)";
    if (statsVisitFilter === "not_checked_in") return "Человек ещё не прошло";
    return "Человек по оплаченным билетам (всего)";
  }

  /** Даты для вкладки «Сеансы» — только дни с сеансами выбранного канала. */
  const scheduleDateOptions = useMemo(() => {
    if (!slotsData) return [];
    const slots =
      scheduleKindFilter === "all" ?
        slotsData.slots
      : slotsData.slots.filter((s) => s.kind === scheduleKindFilter);
    return [...new Set(slots.map((s) => s.dateKey))].sort();
  }, [slotsData, scheduleKindFilter]);

  useEffect(() => {
    if (tab !== "schedule" || scheduleDateOptions.length === 0) return;
    if (scheduleDateOptions.includes(selectedDate)) return;
    const today = todayDateKey();
    const upcoming = scheduleDateOptions.find((d) => d >= today);
    setSelectedDate(upcoming ?? scheduleDateOptions[scheduleDateOptions.length - 1]!);
  }, [tab, scheduleDateOptions, selectedDate]);

  /** Даты для вкладки «Статистика» — только дни с сеансами выбранного события. */
  const statsDateOptions = useMemo(() => {
    if (!slotsData) return [];
    const slots =
      statsKindFilter === "all" ?
        slotsData.slots
      : slotsData.slots.filter((s) => s.kind === statsKindFilter);
    return [...new Set(slots.map((s) => s.dateKey))].sort();
  }, [slotsData, statsKindFilter]);

  useEffect(() => {
    if (
      (tab !== "stats" && tab !== "stats-sessions") ||
      statsDateBy === "purchase" ||
      statsPeriod !== "day" ||
      statsKindFilter === "all" ||
      statsDateOptions.length === 0
    ) {
      return;
    }
    if (statsDateOptions.includes(selectedDate)) return;
    const today = todayDateKey();
    const upcoming = statsDateOptions.find((d) => d >= today);
    setSelectedDate(upcoming ?? statsDateOptions[statsDateOptions.length - 1]!);
  }, [tab, statsDateBy, statsPeriod, statsKindFilter, statsDateOptions, selectedDate]);

  const deleteSlotsForSelectedDate = useCallback(async () => {
    if (!slotsData) return;
    if (
      !window.confirm(
        `Удалить все слоты за дату ${selectedDate} (часовой пояс: ${slotsData.timezone})?\n\n` +
          "Сеансы, к которым привязан хотя бы один заказ, не удалятся — останутся в календаре.",
      )
    ) {
      return;
    }
    setErrMsg("");
    setInfoMsg("");
    setLoading(true);
    try {
      const res = await apiFetch<{
        deleted: number;
        skippedDueToOrders: number;
        message?: string;
        timezone?: string;
      }>(`/api/admin/slots/bulk-day?date=${encodeURIComponent(selectedDate)}`, { method: "DELETE" });
      setInfoMsg(
        res.message ??
          `Удалено: ${res.deleted}. Пропущено (есть заказы): ${res.skippedDueToOrders}. TZ: ${res.timezone ?? slotsData.timezone}.`,
      );
      setModal({ type: "none" });
      await loadSlots();
    } catch (err: unknown) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [slotsData, selectedDate, loadSlots]);

  if (!authChecked) {
    return (
      <div className="admin-inner">
        <div className="admin-empty">
          <span className="admin-spinner" aria-hidden />
        </div>
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="admin-inner admin-login">
        <div className="admin-login-card">
          <h1 className="admin-login-title">Вход</h1>
          <p className="admin-login-sub">Секрет из окружения сервера (ADMIN_API_SECRET)</p>
          <p className="admin-login-sub" style={{ marginTop: "0.35rem", fontSize: "0.85em", opacity: 0.85 }}>
            После успешного входа секрет сохраняется в этом браузере (localStorage).
          </p>
          {loginErr ? <div className="admin-alert admin-alert--err">{loginErr}</div> : null}
          <form onSubmit={onLogin}>
            <label htmlFor="admin-secret">Секрет</label>
            <input
              id="admin-secret"
              name="secret"
              type="password"
              autoComplete="current-password"
              required
              value={adminSecretInput}
              onChange={(ev) => setAdminSecretInput(ev.target.value)}
            />
            <div style={{ marginTop: "1rem" }}>
              <button type="submit" className="btn">
                Войти
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-inner">
      <header className="admin-app-header">
        <div className="admin-brand">
          <span className="admin-brand-mark">DEI</span>
          <h1 className="admin-brand-title">Админка билетов</h1>
        </div>
        <div className="admin-header-right">
          <details className="admin-summer-menu admin-storefront-menu">
            <summary className="admin-storefront-menu__summary" aria-label="Открыть страницу покупки билетов">
              <span className="admin-storefront-menu__label">Витрина</span>
              <span className="admin-storefront-menu__value">Открыть…</span>
            </summary>
            <div className="admin-summer-menu__panel admin-summer-menu__panel--end">
              {ADMIN_TICKET_STOREFRONTS.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="admin-summer-menu__link"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {item.label}
                </a>
              ))}
            </div>
          </details>
          <details className="admin-summer-menu admin-storefront-menu">
            <summary className="admin-storefront-menu__summary" aria-label="Открыть сканер билетов">
              <span className="admin-storefront-menu__label">Сканер</span>
              <span className="admin-storefront-menu__value">Открыть…</span>
            </summary>
            <div className="admin-summer-menu__panel admin-summer-menu__panel--end">
              {ADMIN_STAFF_SCANNERS.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="admin-summer-menu__link"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {item.label}
                </a>
              ))}
            </div>
          </details>
          <a className="btn-ghost" href="/kassa">
            Касса
          </a>
          <a className="btn-ghost" href="/admin/occupancy">
            Загрузка
          </a>
          <button type="button" className="btn-ghost" onClick={() => void logout()}>
            Выйти
          </button>
        </div>
      </header>

      {errMsg ? <div className="admin-alert admin-alert--err">{errMsg}</div> : null}
      {infoMsg ? <div className="admin-alert admin-alert--ok">{infoMsg}</div> : null}

      <div className="admin-tabs" role="tablist" aria-label="Разделы">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "orders"}
          onClick={() => setTab("orders")}
        >
          {ordersData ? `Заявки · ${activeOrders.length}` : "Заявки"}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "schedule"}
          onClick={() => setTab("schedule")}
        >
          Сеансы
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "stats"}
          onClick={() => setTab("stats")}
        >
          {checkInStats && salesStats && tab === "stats" ?
            `Статистика · прод. ${salesStats.sold.total} · прошло ${checkInStats.peopleCheckedIn}/${checkInStats.peopleTotal}`
          : "Статистика"}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "stats-sessions"}
          onClick={() => setTab("stats-sessions")}
        >
          {statsSessionsCount > 0 ? `По сеансам · ${statsSessionsCount}` : "По сеансам"}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "promos"}
          onClick={() => setTab("promos")}
        >
          Промокоды
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "print"}
          onClick={() => setTab("print")}
        >
          Печатные
        </button>
      </div>

      {tab === "orders" ? (
        <section className="admin-panel admin-panel--tight" id="tab-orders" aria-label="Заявки">
          <div className="admin-panel-head admin-panel-head--tight">
            <div className="admin-toolbar-row">
              <button
                type="button"
                className={`btn btn-secondary ${loading ? "is-loading" : ""}`}
                onClick={() => void loadOrders()}
                disabled={loading}
              >
                Обновить
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void downloadCustomersCsv()}
              >
                CSV покупателей
              </button>
              {ordersData ? (
                <span className="admin-hint">
                  Заявок: {filteredOrders.length} · билетов: {filteredTicketCount}
                  {ordersData.total !== ordersData.orders.length ?
                    ` · в БД по фильтру: ${ordersData.total}`
                  : null}
                  {ordersData.truncated ?
                    " · список обрезан лимитом — уточните событие или дату"
                  : null}
                </span>
              ) : null}
            </div>
            <div className="admin-order-filters">
              <label>
                Событие
                <select
                  value={orderEventKindFilter}
                  onChange={(e) => setOrderEventKindFilter(e.target.value)}
                  aria-label="Фильтр по событию"
                >
                  <option value="all">Все события</option>
                  {orderEventKindOptions.map((kind) => (
                    <option key={kind} value={kind}>
                      {slotSalesChannelLabel(kind)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Дата сеанса
                <select
                  value={orderEventDateFilter}
                  onChange={(e) => setOrderEventDateFilter(e.target.value)}
                  aria-label="Фильтр по дате сеанса"
                >
                  <option value="all">Все даты</option>
                  {orderEventDateOptions.map((dateKey) => (
                    <option key={dateKey} value={dateKey}>
                      {formatDateKeyShort(dateKey)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Оплата
                <select
                  value={orderPayFilter}
                  onChange={(e) => setOrderPayFilter(e.target.value as OrderPayFilter)}
                  aria-label="Фильтр по оплате"
                >
                  <option value="all">Все активные (PAID, PENDING, REFUNDED)</option>
                  <option value="paid">Только PAID</option>
                  <option value="pending">Только PENDING</option>
                  <option value="refunded">Только возвращённые</option>
                  <option value="failed">Неудачные и отменённые (FAILED, CANCELLED)</option>
                </select>
              </label>
              <label>
                Проход по билету
                <select
                  value={orderVisitFilter}
                  onChange={(e) => setOrderVisitFilter(e.target.value as OrderVisitFilter)}
                  aria-label="Фильтр по проходу"
                  disabled={
                    orderPayFilter === "pending" ||
                    orderPayFilter === "refunded" ||
                    orderPayFilter === "failed"
                  }
                  title={
                    orderPayFilter === "pending" ? "У PENDING ещё нет погашенных билетов"
                    : orderPayFilter === "refunded" ? "У возвращённых заказов проход не учитывается"
                    : orderPayFilter === "failed" ? "Для FAILED и CANCELLED проход не применяется"
                    : undefined
                  }
                >
                  <option value="all">Все</option>
                  <option value="visited">Прошёл (все билеты отмечены)</option>
                  <option value="not_visited">Не прошёл (ни одного скана)</option>
                  <option value="partial">Частично</option>
                  <option value="not_full">Не прошёл полностью (0 или частично)</option>
                </select>
              </label>
            </div>
            <p className="admin-hint admin-hint--inline">Строка — кратко; полные данные по нажатию.</p>
          </div>
          {!ordersData ? (
            <div className="admin-empty admin-empty--compact">Загрузка…</div>
          ) : ordersListPool.length === 0 ? (
            <div className="admin-empty admin-empty--compact">
              {orderPayFilter === "failed" ?
                "Нет неудачных или отменённых заявок"
              : "Нет активных заявок"}
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="admin-empty admin-empty--compact">Нет заявок по выбранным фильтрам</div>
          ) : (
            <div className="admin-order-list" role="list">
              {filteredOrders.map((o) => {
                const st = o.status.toLowerCase();
                const pillClass =
                  st === "paid" ? "paid"
                  : st === "pending" ? "pending"
                  : st === "failed" ? "failed"
                  : st === "refunded" ? "refunded"
                  : "cancelled";
                const visitPill = visitPillForOrder(o.visitState);
                const createdShort = formatDisplayDateTime(o.createdAt);
                const seatLine = orderSeatListLine(o);
                return (
                  <button
                    key={o.id}
                    type="button"
                    className="admin-order-row"
                    role="listitem"
                    onClick={() => setModal({ type: "order", order: o })}
                  >
                    <div className="admin-order-row__left">
                      <span className="mono admin-order-row__time">{createdShort}</span>
                      <div className="admin-order-row__pills">
                        <span className={`pill ${pillClass}`}>{o.status}</span>
                        {o.complimentary ? <span className="pill pending">Пригласительный</span> : null}
                        {visitPill ? <span className={`pill ${visitPill.cls}`}>{visitPill.label}</span> : null}
                      </div>
                    </div>
                    <div className="admin-order-row__mid">
                      <span className="admin-order-row__name">{truncateText(o.customer.name, 28)}</span>
                      <span className="admin-order-row__email mono">{truncateText(o.customer.email, 36)}</span>
                    </div>
                    <div className="admin-order-row__sum mono">{formatMinorUnits(o.amountCents, o.currency)}</div>
                    <div className="admin-order-row__slot">
                      <span className="admin-order-row__slot-title">{truncateText(o.slot.title, 40)}</span>
                      <span className="admin-order-row__slot-time mono">
                        {formatDisplayDateTime(o.slot.startsAt)}
                      </span>
                      {seatLine ? (
                        <span className="admin-order-row__seats mono" title={seatLine}>
                          {truncateText(seatLine, 56)}
                        </span>
                      ) : null}
                    </div>
                    <span className="admin-order-row__chev" aria-hidden>
                      →
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {tab === "schedule" ? (
        <section className="admin-panel admin-panel--tight" id="tab-schedule" aria-label="Сеансы по дате">
          <div className="admin-panel-head admin-panel-head--stack admin-panel-head--tight">
            <div className="admin-toolbar-row">
              <button
                type="button"
                className={`btn btn-secondary ${loading ? "is-loading" : ""}`}
                onClick={() => void loadSlots()}
                disabled={loading}
              >
                Обновить
              </button>
              <label className="admin-check">
                <input
                  type="checkbox"
                  checked={showInactive}
                  onChange={(e) => {
                    const v = e.target.checked;
                    setShowInactive(v);
                    void loadSlots({ inactive: v });
                  }}
                />
                Неактивные
              </label>
              {slotsData ? <span className="admin-hint mono">{slotsData.timezone}</span> : null}
            </div>
            {slotsData ? (
              <div className="admin-order-filters admin-schedule-kind-filter">
                <label>
                  Канал продаж / витрина
                  <select
                    value={scheduleKindFilter}
                    onChange={(e) => setScheduleKindFilter(e.target.value as ScheduleKindFilter)}
                    aria-label="Фильтр по каналу продажи"
                  >
                    <option value="all">Все каналы</option>
                    {SLOT_KIND_CHOICES.map((k) => (
                      <option key={k} value={k}>
                        {slotSalesChannelLabel(k)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : null}
            <div className="admin-field admin-field--dateblock">
              <label htmlFor="slot-date">Дата</label>
              <div className="admin-date-row">
                <input
                  id="slot-date"
                  className="admin-date-input"
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-secondary btn-compact"
                  onClick={() => setSelectedDate(todayDateKey())}
                >
                  Сегодня
                </button>
              </div>
              {scheduleDateOptions.length > 0 ? (
                <AdminDateChips
                  dates={scheduleDateOptions}
                  selectedDate={selectedDate}
                  onSelectDate={setSelectedDate}
                />
              ) : slotsData ? (
                <p className="admin-hint admin-hint--tight">
                  {scheduleKindFilter === "all" ?
                    "Нет сеансов — создайте или обновите список."
                  : `Нет сеансов для «${slotSalesChannelLabel(scheduleKindFilter)}».`}
                </p>
              ) : (
                <p className="admin-hint admin-hint--tight">
                  {loading ?
                    "Загружаем список сеансов…"
                  : "Загрузите список — появятся быстрые переходы по датам."}
                </p>
              )}
            </div>
            <div className="admin-schedule-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setModal({ type: "slot-single" })}>
                + Один сеанс
              </button>
              <button type="button" className="btn" onClick={() => setModal({ type: "slot-night" })}>
                + Night of Museums
              </button>
              <button type="button" className="btn" onClick={() => setModal({ type: "slot-belye-nochi" })}>
                + Белые ночи 18+
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setModal({ type: "slot-bulk" })}
                disabled={!slotsData}
              >
                + Группа на день
              </button>
              <button type="button" className="btn" onClick={() => openGardensSales("2026-10-20", "20:00")}>
                Открыть места · Сады 20 окт
              </button>
              <button type="button" className="btn" onClick={() => openGardensSales("2026-11-07", "21:00")}>
                Открыть места · Сады 7 ноя
              </button>
              <button type="button" className="btn" onClick={() => openVivaldiHall("2026-10-13", "sale")}>
                Открыть места · 13 окт
              </button>
              <button type="button" className="btn" onClick={() => openVivaldiHall("2026-10-26", "sale")}>
                Открыть места · 26 окт
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => openVivaldiHall("2026-10-13", "invite")}>
                Пригласительные · 13 окт
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => openVivaldiHall("2026-10-26", "invite")}>
                Пригласительные · 26 окт
              </button>
              {HALL_EVENTS.map((event) => (
                <Fragment key={event.kind}>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => openVivaldiHall(event.date, "sale", event.kind)}
                  >
                    Открыть места · {event.title}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => openVivaldiHall(event.date, "invite", event.kind)}
                  >
                    Пригласительные · {event.title}
                  </button>
                </Fragment>
              ))}
              <a
                href="/dom-rozhdestva"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                Дом Рождества
              </a>
              <StorefrontPageLink kind={GATSBY_DOM_ROZHDESTVA_SLOT_KIND} />
              {HALL_EVENTS.map((event) => (
                <StorefrontPageLink key={`sf-${event.kind}`} kind={event.kind} />
              ))}
              <a
                href="/koncert-vivaldi"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                Вивальди 13 окт
              </a>
              <a
                href="/koncert-vivaldi/26-10"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                Вивальди 26 окт
              </a>
              <a
                href="/sady-snovideniy"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                Сады (6 июл)
              </a>
              <a
                href="/sady-snovideniy-19-07"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                Сады (19 июл, 17:00)
              </a>
              <a
                href="/sady-snovideniy-19-07-2030"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                Сады (19 июл, 20:30)
              </a>
              <a
                href="/sady-snovideniy-20-07"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                Сады (20 июл)
              </a>
              <a
                href="/sady-snovideniy-17-08"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                Сады (17 авг)
              </a>
              <a
                href="/sady-snovideniy-18-08"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                Сады (18 авг)
              </a>
              <a
                href="/sady-snovideniy-07-09"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                Сады (7 сен)
              </a>
              <a
                href="/sady-snovideniy-08-09"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                Сады (8 сен)
              </a>
              <a
                href="/sady-snovideniy-20-10"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                Сады (20 окт)
              </a>
              <a
                href="/sady-snovideniy-07-11"
                className="btn btn-secondary"
                target="_blank"
                rel="noopener noreferrer"
              >
                Сады (7 ноя)
              </a>
              <details className="admin-summer-menu">
                <summary className="btn btn-secondary">Купить билет - лето ▾</summary>
                <div className="admin-summer-menu__panel">
                  <a
                    href="/buy-tickets-summer"
                    className="admin-summer-menu__link"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Купить билет - лето
                  </a>
                  <a
                    href="/buy-tickets-smr"
                    className="admin-summer-menu__link"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Купить билет лето v2
                  </a>
                </div>
              </details>
              <button
                type="button"
                className="btn btn-danger"
                disabled={!slotsData || loading || slotsForSelectedDate.length === 0}
                title="Удаляются только слоты без заказов за выбранную дату"
                onClick={() => void deleteSlotsForSelectedDate()}
              >
                Удалить все за дату
              </button>
            </div>
            <p className="admin-hint admin-hint--inline">
              Сеанс — строка; изменения и удаление в окне. «Удалить все за дату» — пустые слоты за выбранный день; с
              заказами не снимаются.
            </p>
          </div>
          {!slotsData ? (
            <div className="admin-empty admin-empty--compact">
              {loading ? "Загрузка…" : "Список сеансов не загружен."}
            </div>
          ) : (
            <>
              {slotsForSelectedDate.length === 0 ? (
                <div className="admin-empty admin-empty--compact">На эту дату сеансов нет</div>
              ) : slotsForSelectedDateVisible.length === 0 ? (
                <div className="admin-empty admin-empty--compact">
                  На эту дату нет сеансов для выбранного канала продажи.
                </div>
              ) : (
                <div className="admin-slot-list" role="list">
                  {slotsForSelectedDateVisible.map((s) => {
                    const cap = s.capacity == null ? "∞" : String(s.capacity);
                    const free =
                      s.capacity == null ?
                        "—"
                      : String(Math.max(0, s.capacity - s.soldPaid - s.pendingReserved));
                    return (
                      <button
                        key={s.id}
                        type="button"
                        className="admin-slot-row"
                        role="listitem"
                        title={`Канал: ${slotSalesChannelLabel(s.kind)} (${s.kind})`}
                        onClick={() => setModal({ type: "slot-edit", slot: s })}
                      >
                        <div className="admin-slot-row__time mono">{s.timeKey}</div>
                        <div className="admin-slot-row__main">
                          <span className="admin-slot-row__title">{truncateText(s.title, 48)}</span>
                          <span className="admin-slot-row__meta mono">
                            <span className="admin-slot-channel">{slotSalesChannelLabel(s.kind)}</span>
                            {" · "}
                            {formatMinorUnits(s.priceCents, s.currency)} · опл. {s.soldPaid} · ожид.{" "}
                            {s.pendingReserved} · места {free}/{cap}
                            {s.kind === DOM_ROZHDESTVA_SLOT_KIND && s.registrationOpen === false ?
                              " · рег. выкл"
                            : ""}
                            {s.kind === DOM_ROZHDESTVA_SLOT_KIND && s.salesOpen === false ?
                              " · продажи закрыты"
                            : ""}
                          </span>
                        </div>
                        <span className={`pill ${s.active ? "slot-on" : "slot-off"}`}>
                          {s.active ? "активен" : "выкл"}
                        </span>
                        <span className="admin-order-row__chev" aria-hidden>
                          →
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      ) : null}

      {tab === "stats" || tab === "stats-sessions" ? (
        <section
          className="admin-panel admin-panel--tight"
          id={tab === "stats" ? "tab-stats" : "tab-stats-sessions"}
          aria-label={tab === "stats" ? "Статистика за период" : "Статистика по сеансам"}
        >
          <div className="admin-panel-head admin-panel-head--stack admin-panel-head--tight">
            <div className="admin-toolbar-row">
              <button
                type="button"
                className={`btn btn-secondary ${statsLoading ? "is-loading" : ""}`}
                onClick={() => void loadDayStats()}
                disabled={statsLoading}
              >
                Обновить
              </button>
              {checkInStats && salesStats ? (
                <span className="admin-hint">
                  Обновление каждые 20 с · {checkInStats.timezone} · по дате сеанса
                  {statsQueryRange ? ` · ${formatStatsRangeLabel(statsQueryRange.from, statsQueryRange.to)}` : ""}
                  {statsKindFilter === "all" ? "" : ` · ${slotSalesChannelLabel(statsKindFilter)}`}
                  {statsViewKind && storefrontPageHref(statsViewKind) ?
                    <>
                      {" · "}
                      <a href={storefrontPageHref(statsViewKind)!} target="_blank" rel="noreferrer">
                        витрина
                      </a>
                    </>
                  : null}
                </span>
              ) : statsPeriod === "storefront" && statsKindFilter === "all" ? (
                <span className="admin-hint">Выберите витрину в фильтре «Событие»</span>
              ) : statsPeriod === "storefront" && slotsData && !statsQueryRange ? (
                <span className="admin-hint">Нет сеансов у выбранной витрины</span>
              ) : (
                <span className="admin-hint">Загрузка…</span>
              )}
            </div>
            <p className="admin-hint admin-hint--inline">
              {statsDateBy === "purchase" ?
                "Продажи по типам билета за выбранный период по дате покупки (оплаты) заказа. Проход на входе считается по дате сеанса."
              : "Продажи по типам билета и проход на входе за день, последние 7 дней, все дни выбранной витрины или свой период. Считается по дате сеанса."}
            </p>
            <div className="admin-field admin-field--dateblock">
              <span className="admin-field-caption">Считать продажи</span>
              <div className="admin-date-chips admin-date-chips--flush">
                <button
                  type="button"
                  className={`admin-chip ${statsDateBy === "slot" ? "admin-chip--on" : ""}`}
                  onClick={() => setStatsDateBy("slot")}
                >
                  По дате сеанса
                </button>
                <button
                  type="button"
                  className={`admin-chip ${statsDateBy === "purchase" ? "admin-chip--on" : ""}`}
                  onClick={() => {
                    setStatsDateBy("purchase");
                    if (statsPeriod === "storefront") setStatsPeriod("week");
                  }}
                >
                  По дате покупки
                </button>
              </div>
              <span className="admin-field-caption">Период</span>
              <div className="admin-date-chips admin-date-chips--flush">
                <button
                  type="button"
                  className={`admin-chip ${statsPeriod === "day" ? "admin-chip--on" : ""}`}
                  onClick={() => {
                    setStatsPeriod("day");
                    setStatsSlotId("");
                  }}
                >
                  День
                </button>
                <button
                  type="button"
                  className={`admin-chip ${statsPeriod === "week" ? "admin-chip--on" : ""}`}
                  onClick={() => {
                    setStatsPeriod("week");
                    setStatsSlotId("");
                  }}
                >
                  7 дней
                </button>
                {statsDateBy === "slot" ? (
                  <button
                    type="button"
                    className={`admin-chip ${statsPeriod === "storefront" ? "admin-chip--on" : ""}`}
                    onClick={() => {
                      setStatsPeriod("storefront");
                      setStatsSlotId("");
                    }}
                  >
                    Все дни витрины
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`admin-chip ${statsPeriod === "custom" ? "admin-chip--on" : ""}`}
                  onClick={() => {
                    setStatsPeriod("custom");
                    setStatsSlotId("");
                  }}
                >
                  Свой период
                </button>
              </div>
              {statsPeriod === "day" ? (
                <>
                  <label htmlFor="stats-date" className="admin-period-day-label">
                    {statsDateBy === "purchase" ? "Дата покупки" : "Дата сеансов"}
                  </label>
                  <div className="admin-date-row">
                    <input
                      id="stats-date"
                      className="admin-date-input"
                      type="date"
                      value={selectedDate}
                      onChange={(e) => setSelectedDate(e.target.value)}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-compact"
                      onClick={() => setSelectedDate(todayDateKey())}
                    >
                      Сегодня
                    </button>
                  </div>
                  {statsDateBy === "slot" && statsDateOptions.length > 0 ? (
                    <AdminDateChips
                      dates={statsDateOptions}
                      selectedDate={selectedDate}
                      onSelectDate={setSelectedDate}
                    />
                  ) : null}
                </>
              ) : statsPeriod === "week" ? (
                <p className="admin-hint admin-hint--tight">
                  {statsQueryRange ?
                    `Последние 7 дней: ${formatStatsRangeLabel(statsQueryRange.from, statsQueryRange.to)}, включая сегодня`
                  : ""}
                </p>
              ) : statsPeriod === "storefront" ? (
                <p className="admin-hint admin-hint--tight">
                  {statsKindFilter === "all" ?
                    "Сначала выберите витрину в фильтре «Событие» — отчёт покроет все её сеансы"
                  : statsQueryRange ?
                    `Все дни «${slotSalesChannelLabel(statsKindFilter)}»: ${formatStatsRangeLabel(statsQueryRange.from, statsQueryRange.to)}`
                  : slotsData ?
                    `У «${slotSalesChannelLabel(statsKindFilter)}» пока нет сеансов`
                  : "Загрузка сеансов…"}
                </p>
              ) : (
                <div className="admin-date-row">
                  <label className="admin-period-bound">
                    С
                    <input
                      className="admin-date-input"
                      type="date"
                      value={statsFrom}
                      onChange={(e) => setStatsFrom(e.target.value)}
                      aria-label="Начало периода"
                    />
                  </label>
                  <label className="admin-period-bound">
                    По
                    <input
                      className="admin-date-input"
                      type="date"
                      value={statsTo}
                      onChange={(e) => setStatsTo(e.target.value)}
                      aria-label="Конец периода"
                    />
                  </label>
                </div>
              )}
            </div>
            <div className="admin-order-filters">
              <label>
                Событие
                <select
                  value={statsKindFilter}
                  onChange={(e) => {
                    setStatsKindFilter(e.target.value as ScheduleKindFilter);
                    setStatsSlotId("");
                  }}
                  aria-label="Фильтр по событию"
                >
                  <option value="all">Все события</option>
                  {SLOT_KIND_CHOICES.map((k) => (
                    <option key={k} value={k}>
                      {slotSalesChannelLabel(k)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Сеанс
                <select
                  value={statsSlotId}
                  onChange={(e) => setStatsSlotId(e.target.value)}
                  aria-label="Фильтр по сеансу"
                  disabled={!slotsData}
                >
                  <option value="">{statsRangeIsSingleDay ? "Все сеансы за день" : "Все сеансы за период"}</option>
                  {statsSlotOptions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {statsWhenLabel(s.dateKey, s.timeKey, statsRangeIsSingleDay)} — {truncateText(s.title, 36)} ({slotSalesChannelLabel(s.kind)})
                    </option>
                  ))}
                </select>
              </label>
              {statsViewKind && storefrontPageHref(statsViewKind) ? (
                <StorefrontPageLink kind={statsViewKind} className="btn btn-secondary">
                  Открыть витрину
                </StorefrontPageLink>
              ) : null}
              <label>
                Проход на входе
                <select
                  value={statsVisitFilter}
                  onChange={(e) => setStatsVisitFilter(e.target.value as CheckInStatsStatus)}
                  aria-label="Фильтр по проходу"
                >
                  <option value="all">Все (сводка)</option>
                  <option value="checked_in">Прошёл</option>
                  <option value="not_checked_in">Не прошёл</option>
                </select>
              </label>
            </div>
          </div>

          {!checkInStats || !salesStats || !salesReport ? (
            <div className="admin-empty admin-empty--compact">
              {statsPeriod === "storefront" && statsKindFilter === "all" ?
                "Выберите витрину в фильтре «Событие»"
              : statsPeriod === "storefront" && slotsData && !statsQueryRange ?
                "Нет сеансов у выбранной витрины"
              : statsLoading ?
                "Загрузка…"
              : "Нет данных"}
            </div>
          ) : (
            <div className="admin-stats-panel">
              {tab === "stats" ? (
                <>
              <section className="admin-stats-section" aria-label="Продажи за период">
                <h3 className="admin-stats-section__title">
                  Отчёт о продажах
                  {statsQueryRange ? ` · ${formatStatsRangeLabel(statsQueryRange.from, statsQueryRange.to)}` : ""}
                </h3>
                {salesStats.revenue && salesStats.revenue.length > 0 ? (
                  <div className="admin-stats-kpi">
                    {salesStats.revenue.map((rev) => (
                      <div
                        key={rev.currency}
                        className="admin-stats-kpi__card admin-stats-kpi__card--primary"
                      >
                        <div className="admin-stats-kpi__value admin-stats-kpi__value--money">
                          {formatMinorUnits(rev.netCents, rev.currency)}
                        </div>
                        <div className="admin-stats-kpi__label">Сумма продаж</div>
                        <div className="admin-stats-kpi__sub mono">
                          оплачено {formatMinorUnits(rev.paidCents, rev.currency)}
                          {(rev.groupCents ?? 0) > 0 || (salesStats.sold.group ?? 0) > 0 ?
                            ` · групповые ${formatMinorUnits(rev.groupCents ?? 0, rev.currency)}`
                          : ""}
                          {rev.refundedCents > 0 ?
                            ` · возвраты ${formatMinorUnits(rev.refundedCents, rev.currency)}`
                          : ""}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
                <p className="admin-stats-section__hint">
                  Сумма продаж — оплаченные заказы за вычетом возвратов плюс номинал групповых
                  билетов (цена взрослого или детского на сеансе). Бронь — неоплаченные заявки
                  (PENDING) · Продано — оплаченные билеты без возврата, групповые — отдельно ·
                  Возврат — билеты с возвратом. Промокоды — те же категории с промокодом, разрез
                  тех же продаж, а не отдельные билеты.
                </p>
                <div className="admin-stats-by-slot admin-stats-report">
                  <table>
                    <thead>
                      <tr>
                        <th>Наименование</th>
                        <th className="num">Квота, шт</th>
                        <th className="num">Бронь, шт</th>
                        <th className="num">Продано, шт</th>
                        <th className="num">Возврат, шт</th>
                      </tr>
                    </thead>
                    <tbody>
                      {salesReportTree.map(({ row, promos }) => {
                        const expandable = promos.length > 0;
                        const open = openSalesGroups.has(row.key);
                        const cells = (r: SalesReportRow) => (
                          <>
                            <td className="num">{salesQuotaCell(r.quota)}</td>
                            <td className="num">{salesNumCell(r.reserved)}</td>
                            <td className="num">{r.sold}</td>
                            <td className="num">{salesNumCell(r.refunded)}</td>
                          </>
                        );
                        return (
                          <Fragment key={row.key}>
                            <tr className={row.kind === "promo" ? "admin-stats-report__promo" : undefined}>
                              <td className="admin-stats-row-title">
                                {expandable ?
                                  <button
                                    type="button"
                                    className="admin-stats-report__toggle"
                                    aria-expanded={open}
                                    onClick={() => toggleSalesGroup(row.key)}
                                  >
                                    <span className="admin-stats-report__chevron" aria-hidden>
                                      {open ? "▾" : "▸"}
                                    </span>
                                    {row.label}
                                    <span className="admin-stats-report__count">
                                      промокодов: {promos.length}
                                    </span>
                                  </button>
                                : row.kind === "promo" && !row.label.includes(SALES_PROMO_SPLIT) ?
                                  `Промокод ${row.label}`
                                : row.label}
                              </td>
                              {cells(row)}
                            </tr>
                            {expandable && open ?
                              promos.map((promo) => (
                                <tr
                                  key={promo.key}
                                  className="admin-stats-report__promo admin-stats-report__child"
                                >
                                  <td className="admin-stats-row-title">
                                    {salesPromoCodeTitle(promo.label)}
                                  </td>
                                  {cells(promo)}
                                </tr>
                              ))
                            : null}
                          </Fragment>
                        );
                      })}
                      <tr className="admin-stats-report__total">
                        <td className="admin-stats-row-title">Итого билетов</td>
                        <td className="num">
                          {salesQuotaCell(
                            salesReport.totals.quota,
                            salesReport.totals.quotaHasUnlimited,
                          )}
                        </td>
                        <td className="num">{salesNumCell(salesReport.totals.reserved)}</td>
                        <td className="num">{salesReport.totals.sold}</td>
                        <td className="num">{salesNumCell(salesReport.totals.refunded)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="admin-stats-section" aria-label="Проход на входе">
                <h3 className="admin-stats-section__title">Проход на входе</h3>
                <p className="admin-stats-section__hint">Люди по полю «входов» на билете (admissionCount)</p>
              {statsVisitFilter === "all" ? (
                <div className="admin-stats-kpi">
                  <div className="admin-stats-kpi__card admin-stats-kpi__card--primary">
                    <div className="admin-stats-kpi__value">{checkInStats.peopleCheckedIn}</div>
                    <div className="admin-stats-kpi__label">Прошло (чел.)</div>
                    <div className="admin-stats-kpi__sub mono">
                      билетов {checkInStats.ticketsCheckedIn} / {checkInStats.ticketsTotal}
                    </div>
                  </div>
                  <div className="admin-stats-kpi__card">
                    <div className="admin-stats-kpi__value">{checkInStats.peopleNotCheckedIn}</div>
                    <div className="admin-stats-kpi__label">Не прошло (чел.)</div>
                    <div className="admin-stats-kpi__sub mono">
                      билетов {checkInStats.ticketsNotCheckedIn}
                    </div>
                  </div>
                  <div className="admin-stats-kpi__card">
                    <div className="admin-stats-kpi__value">{checkInStats.peopleTotal}</div>
                    <div className="admin-stats-kpi__label">Всего по билетам (чел.)</div>
                  </div>
                </div>
              ) : (
                <div className="admin-stats-kpi">
                  <div className="admin-stats-kpi__card admin-stats-kpi__card--primary">
                    <div className="admin-stats-kpi__value">{checkInStats.countPeople}</div>
                    <div className="admin-stats-kpi__label">{statsKpiLabel()}</div>
                    <div className="admin-stats-kpi__sub mono">
                      билетов {checkInStats.countTickets}
                      {statsSlotId ? "" : ` · из ${checkInStats.peopleTotal} чел. ${statsRangeIsSingleDay ? "за день" : "за период"}`}
                    </div>
                  </div>
                </div>
              )}
              </section>
                </>
              ) : statsSlotId ? (
                <div className="admin-empty admin-empty--compact">
                  Выбран один сеанс — разбивка по всем сеансам доступна без фильтра «Сеанс».{" "}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setStatsSlotId("")}
                  >
                    Показать все сеансы
                  </button>
                </div>
              ) : (
                <>
                  {salesByDay.length > 0 ? (
                    <section className="admin-stats-section" aria-label="Продажи по сеансам">
                      <div className="admin-stats-section__head">
                        <h3 className="admin-stats-section__title">
                          Продажи по сеансам
                          {statsQueryRange ? ` · ${formatStatsRangeLabel(statsQueryRange.from, statsQueryRange.to)}` : ""}
                        </h3>
                        {salesByDay.length > 1 ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => {
                              const allOpen = salesByDay.every((d) => openStatsSalesDays.has(d.dateKey));
                              setOpenStatsSalesDays(
                                allOpen ? new Set() : new Set(salesByDay.map((d) => d.dateKey)),
                              );
                            }}
                          >
                            {salesByDay.every((d) => openStatsSalesDays.has(d.dateKey)) ?
                              "Свернуть все"
                            : "Развернуть все"}
                          </button>
                        ) : null}
                      </div>
                      <p className="admin-stats-section__hint">
                        Сеансы сгруппированы по дням. Нажмите на день, чтобы раскрыть сеансы, или на сеанс — чтобы открыть сводку по нему.
                      </p>
                      <div className="admin-stats-by-slot">
                        <table>
                          <thead>
                            <tr>
                              <th>Дата / время</th>
                              <th>Сеанс</th>
                              {gatsbyStatsView ? (
                                <>
                                  <th className="num">Dress-code</th>
                                  <th className="num">Стандарт</th>
                                </>
                              ) : (
                                <>
                                  <th className="num">Взр.</th>
                                  <th className="num">Дет.</th>
                                  <th className="num">Льг.</th>
                                  <th className="num">Груп.</th>
                                </>
                              )}
                              <th className="num">Всего</th>
                            </tr>
                          </thead>
                          <tbody>
                            {salesByDay.map((day) => {
                              const open = salesByDay.length === 1 || openStatsSalesDays.has(day.dateKey);
                              return (
                                <Fragment key={day.dateKey}>
                                  <tr className="admin-stats-day-group">
                                    <td colSpan={2}>
                                      <button
                                        type="button"
                                        className="admin-stats-report__toggle"
                                        aria-expanded={open}
                                        onClick={() => toggleStatsSalesDay(day.dateKey)}
                                      >
                                        <span className="admin-stats-report__chevron" aria-hidden>
                                          {open ? "▾" : "▸"}
                                        </span>
                                        <span>{day.label}</span>
                                        <span className="admin-stats-report__count">
                                          ({day.rows.length})
                                        </span>
                                      </button>
                                    </td>
                                    {gatsbyStatsView ? (
                                      <>
                                        <td className="num">{day.concession}</td>
                                        <td className="num">{day.adult}</td>
                                      </>
                                    ) : (
                                      <>
                                        <td className="num">{day.adult}</td>
                                        <td className="num">{day.child}</td>
                                        <td className="num">{day.concession}</td>
                                        <td className="num">{day.group}</td>
                                      </>
                                    )}
                                    <td className="num">{day.total}</td>
                                  </tr>
                                  {open ?
                                    day.rows.map((row) => (
                                      <tr
                                        key={row.slotId}
                                        className="admin-stats-day-child"
                                        role="button"
                                        tabIndex={0}
                                        title="Нажмите, чтобы отфильтровать по сеансу"
                                        style={{ cursor: "pointer" }}
                                        onClick={() => {
                                          setStatsSlotId(row.slotId);
                                          setTab("stats");
                                        }}
                                        onKeyDown={(e) => {
                                          if (e.key === "Enter" || e.key === " ") {
                                            e.preventDefault();
                                            setStatsSlotId(row.slotId);
                                            setTab("stats");
                                          }
                                        }}
                                      >
                                        <td className="mono">{row.timeKey}</td>
                                        <td className="admin-stats-row-title">{truncateText(row.title, 48)}</td>
                                        {gatsbyStatsView ? (
                                          <>
                                            <td className="num">{row.concession}</td>
                                            <td className="num">{row.adult}</td>
                                          </>
                                        ) : (
                                          <>
                                            <td className="num">{row.adult}</td>
                                            <td className="num">{row.child}</td>
                                            <td className="num">{row.concession}</td>
                                            <td className="num">{row.group ?? 0}</td>
                                          </>
                                        )}
                                        <td className="num">{row.total}</td>
                                      </tr>
                                    ))
                                  : null}
                                </Fragment>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  ) : null}

                  {checkInByDay.length > 0 ? (
                    <section className="admin-stats-section" aria-label="Проход на входе по сеансам">
                      <div className="admin-stats-section__head">
                        <h3 className="admin-stats-section__title">Проход на входе по сеансам</h3>
                        {checkInByDay.length > 1 ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => {
                              const allOpen = checkInByDay.every((d) => openStatsCheckInDays.has(d.dateKey));
                              setOpenStatsCheckInDays(
                                allOpen ? new Set() : new Set(checkInByDay.map((d) => d.dateKey)),
                              );
                            }}
                          >
                            {checkInByDay.every((d) => openStatsCheckInDays.has(d.dateKey)) ?
                              "Свернуть все"
                            : "Развернуть все"}
                          </button>
                        ) : null}
                      </div>
                      <div className="admin-stats-by-slot">
                        <table>
                          <thead>
                            <tr>
                              <th>Дата / время</th>
                              <th>Сеанс</th>
                              <th className="num">
                                {statsVisitFilter === "checked_in" ?
                                  "Прошло"
                                : statsVisitFilter === "not_checked_in" ?
                                  "Не прошло"
                                : "Всего"}
                                , чел.
                              </th>
                              <th className="num">Прошло</th>
                              <th className="num">Не прошло</th>
                            </tr>
                          </thead>
                          <tbody>
                            {checkInByDay.map((day) => {
                              const open = checkInByDay.length === 1 || openStatsCheckInDays.has(day.dateKey);
                              const dayCount =
                                statsVisitFilter === "checked_in" ? day.peopleCheckedIn
                                : statsVisitFilter === "not_checked_in" ? day.peopleNotCheckedIn
                                : day.peopleTotal;
                              return (
                                <Fragment key={day.dateKey}>
                                  <tr className="admin-stats-day-group">
                                    <td colSpan={2}>
                                      <button
                                        type="button"
                                        className="admin-stats-report__toggle"
                                        aria-expanded={open}
                                        onClick={() => toggleStatsCheckInDay(day.dateKey)}
                                      >
                                        <span className="admin-stats-report__chevron" aria-hidden>
                                          {open ? "▾" : "▸"}
                                        </span>
                                        <span>{day.label}</span>
                                        <span className="admin-stats-report__count">
                                          ({day.rows.length})
                                        </span>
                                      </button>
                                    </td>
                                    <td className="num">{dayCount}</td>
                                    <td className="num">{day.peopleCheckedIn}</td>
                                    <td className="num">{day.peopleNotCheckedIn}</td>
                                  </tr>
                                  {open ?
                                    day.rows.map((row) => (
                                      <tr
                                        key={row.slotId}
                                        className="admin-stats-day-child"
                                        role="button"
                                        tabIndex={0}
                                        title="Нажмите, чтобы отфильтровать по сеансу"
                                        style={{ cursor: "pointer" }}
                                        onClick={() => {
                                          setStatsSlotId(row.slotId);
                                          setTab("stats");
                                        }}
                                        onKeyDown={(e) => {
                                          if (e.key === "Enter" || e.key === " ") {
                                            e.preventDefault();
                                            setStatsSlotId(row.slotId);
                                            setTab("stats");
                                          }
                                        }}
                                      >
                                        <td className="mono">{row.timeKey}</td>
                                        <td className="admin-stats-row-title">{truncateText(row.title, 48)}</td>
                                        <td className="num">{statsCountForSlotRow(row)}</td>
                                        <td className="num">{row.peopleCheckedIn}</td>
                                        <td className="num">{row.peopleNotCheckedIn}</td>
                                      </tr>
                                    ))
                                  : null}
                                </Fragment>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  ) : null}
                </>
              )}
            </div>
          )}
        </section>
      ) : null}

      {tab === "promos" ? (
        <section className="admin-panel admin-panel--tight" id="tab-promos" aria-label="Промокоды">
          <div className="admin-panel-head admin-panel-head--tight">
            <div className="admin-toolbar-row">
              <button
                type="button"
                className={`btn btn-secondary ${loading ? "is-loading" : ""}`}
                onClick={() => void loadPromos()}
                disabled={loading}
              >
                Обновить
              </button>
              <button type="button" className="btn" onClick={() => setModal({ type: "promo-new" })}>
                + Промокод
              </button>
            </div>
            <p className="admin-hint admin-hint--inline">
              Код на сайте / в POST <span className="mono">promoCode</span> или в ссылке /pay?promo=КОД.
              Занято: заявки PENDING+PAID с этим промо. Витрина ограничивает канал (Небо.Река, Ночь музеев, Белые
              ночи 18+, Сады сновидений); «Все витрины» — везде. Скидка 100% (или фикс ≥ суммы заказа) — билет без
              оплаты, сразу после оформления.
            </p>
          </div>
          {!promosData ? (
            <div className="admin-empty admin-empty--compact">Загрузка…</div>
          ) : promosData.length === 0 ? (
            <div className="admin-empty admin-empty--compact">Промокодов пока нет</div>
          ) : (
            <div className="admin-order-list" role="list">
              {promosData.map((p) => {
                const uses =
                  p.maxUses != null ? `${p.reservedOrders} / ${p.maxUses}` : `${p.reservedOrders} / ∞`;
                const kindLabel =
                  p.discountKind === "PERCENT" ? `${p.discountValue}%` : formatMinorUnits(p.discountValue, "BYN");
                return (
                  <button
                    key={p.id}
                    type="button"
                    className="admin-order-row"
                    role="listitem"
                    onClick={() => setModal({ type: "promo-edit", promo: p })}
                  >
                    <div className="admin-order-row__left">
                      <span className={`pill ${p.active ? "paid" : "cancelled"}`}>
                        {p.active ? "активен" : "выкл"}
                      </span>
                    </div>
                    <div className="admin-order-row__mid">
                      <span className="mono admin-order-row__name">{p.code}</span>
                      <span className="admin-order-row__email">
                        {p.slotKind == null ? "все витрины" : slotSalesChannelLabel(p.slotKind)} · скидка {kindLabel}
                      </span>
                    </div>
                    <div className="admin-order-row__sum mono">{uses}</div>
                    <div className="admin-order-row__slot">
                      <span className="admin-order-row__slot-title">
                        {p.validFrom || p.validUntil ?
                          `${p.validFrom ? formatDisplayDateTime(p.validFrom) : "…"} — ${p.validUntil ? formatDisplayDateTime(p.validUntil) : "…"}`
                        : "без срока"}
                      </span>
                    </div>
                    <span className="admin-order-row__chev" aria-hidden>
                      →
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {tab === "print" ? <PrintTicketsAdmin /> : null}

      {modal.type === "order" ? (
        <AdminModalFrame title="Заявка" onClose={() => setModal({ type: "none" })}>
          <OrderModalBody
            key={modal.order.id}
            o={modal.order}
            onFullRefundDone={(kind) => {
              setInfoMsg(
                kind === "duplicate" ?
                  "Заказ уже в статусе возврата (REFUNDED)."
                : "Возврат через bePaid оформлен.",
              );
              setModal({ type: "none" });
              void loadOrders();
            }}
            onTicketRefunded={async () => {
              setInfoMsg("Возврат по билету оформлен.");
              const orderId = modal.order.id;
              try {
                const q = new URLSearchParams({ limit: "2000" });
                if (orderEventKindFilter !== "all") q.set("kind", orderEventKindFilter);
                if (orderEventDateFilter !== "all") q.set("date", orderEventDateFilter);
                const data = await apiFetch<OrdersResponse>(`/api/admin/orders?${q}`);
                setOrdersData(data);
                const next = data.orders.find((x) => x.id === orderId);
                if (next) setModal({ type: "order", order: next });
              } catch (e: unknown) {
                setErrMsg(e instanceof Error ? e.message : String(e));
                void loadOrders();
              }
            }}
            onTicketsCheckedIn={async (msg) => {
              setInfoMsg(msg);
              const orderId = modal.order.id;
              try {
                const q = new URLSearchParams({ limit: "2000" });
                if (orderEventKindFilter !== "all") q.set("kind", orderEventKindFilter);
                if (orderEventDateFilter !== "all") q.set("date", orderEventDateFilter);
                const data = await apiFetch<OrdersResponse>(`/api/admin/orders?${q}`);
                setOrdersData(data);
                const next = data.orders.find((x) => x.id === orderId);
                if (next) setModal({ type: "order", order: next });
              } catch (e: unknown) {
                setErrMsg(e instanceof Error ? e.message : String(e));
                void loadOrders();
              }
            }}
            onPendingCancelled={async () => {
              setInfoMsg("Неоплаченная бронь снята, места снова свободны.");
              setModal({ type: "none" });
              void loadOrders();
            }}
          />
          <div className="admin-modal-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setModal({ type: "none" })}>
              Закрыть
            </button>
          </div>
        </AdminModalFrame>
      ) : null}

      {modal.type === "promo-new" ? (
        <AdminModalFrame title="Новый промокод" onClose={() => setModal({ type: "none" })}>
          <form onSubmit={(e) => void onCreatePromo(e)} className="admin-modal-form">
            <p className="admin-hint admin-hint--tight">
              Код сохраняется в верхнем регистре. Фиксированная скидка — в BYN (как цены сеансов). Витрина «Все» —
              промокод действует на все каналы (Небо.Река, Ночь музеев, Белые ночи 18+, Сады сновидений).
            </p>
            <div className="admin-field">
              <label htmlFor="promo-code">Код</label>
              <input id="promo-code" name="code" required maxLength={40} placeholder="SUMMER2026" />
            </div>
            <div className="admin-field">
              <label htmlFor="promo-slot-kind">Витрина / канал продажи</label>
              <select id="promo-slot-kind" name="slotKind" defaultValue="">
                <option value="">Все витрины</option>
                {SLOT_KIND_CHOICES.map((k) => (
                  <option key={k} value={k}>
                    {slotSalesChannelLabel(k)}
                  </option>
                ))}
              </select>
            </div>
            <div className="admin-field">
              <label htmlFor="promo-kind">Тип скидки</label>
              <select id="promo-kind" name="discountKind" defaultValue="PERCENT">
                <option value="PERCENT">Процент от суммы</option>
                <option value="FIXED_CENTS">Фиксированная сумма (BYN)</option>
              </select>
            </div>
            <div className="admin-row admin-row--modal">
              <div className="admin-field admin-field-narrow">
                <label htmlFor="promo-pct">Процент (1–100)</label>
                <input id="promo-pct" name="discountPercent" type="number" min={1} max={100} defaultValue={10} />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="promo-fix">Скидка BYN (если тип «фикс»)</label>
                <input
                  id="promo-fix"
                  name="discountFixedMajor"
                  type="number"
                  min={0}
                  step={0.01}
                  defaultValue={5}
                />
              </div>
            </div>
            <div className="admin-field admin-field-narrow">
              <label htmlFor="promo-max">Лимит активаций (пусто = без лимита)</label>
              <input id="promo-max" name="maxUses" type="number" min={1} placeholder="∞" />
            </div>
            <div className="admin-row admin-row--modal">
              <div className="admin-field">
                <label htmlFor="promo-vf">Действует с (локально)</label>
                <input id="promo-vf" name="validFrom" type="datetime-local" />
              </div>
              <div className="admin-field">
                <label htmlFor="promo-vu">Действует до</label>
                <input id="promo-vu" name="validUntil" type="datetime-local" />
              </div>
            </div>
            <label className="admin-check admin-check--modal">
              <input type="checkbox" name="active" defaultChecked />
              Активен
            </label>
            <div className="admin-modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setModal({ type: "none" })}>
                Отмена
              </button>
              <button type="submit" className="btn" disabled={loading}>
                Создать
              </button>
            </div>
          </form>
        </AdminModalFrame>
      ) : null}

      {modal.type === "promo-edit" ? (
        <AdminModalFrame title="Промокод" onClose={() => setModal({ type: "none" })}>
          {(() => {
            const p = modal.promo;
            return (
              <form
                key={p.id}
                onSubmit={(e) => void onPatchPromo(e, p.id)}
                className="admin-modal-form"
              >
                <p className="admin-hint admin-hint--tight mono">id: {p.id}</p>
                <div className="admin-field">
                  <label htmlFor="edit-promo-code">Код</label>
                  <input id="edit-promo-code" name="code" required maxLength={40} defaultValue={p.code} />
                </div>
                <div className="admin-field">
                  <label htmlFor="edit-promo-slot-kind">Витрина / канал продажи</label>
                  <select
                    id="edit-promo-slot-kind"
                    name="slotKind"
                    defaultValue={p.slotKind ?? ""}
                  >
                    <option value="">Все витрины</option>
                    {SLOT_KIND_CHOICES.map((k) => (
                      <option key={k} value={k}>
                        {slotSalesChannelLabel(k)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="admin-field">
                  <label htmlFor="edit-promo-kind">Тип скидки</label>
                  <select
                    id="edit-promo-kind"
                    name="discountKind"
                    defaultValue={p.discountKind}
                  >
                    <option value="PERCENT">Процент от суммы</option>
                    <option value="FIXED_CENTS">Фиксированная сумма (BYN)</option>
                  </select>
                </div>
                <div className="admin-row admin-row--modal">
                  <div className="admin-field admin-field-narrow">
                    <label htmlFor="edit-promo-pct">Процент (1–100)</label>
                    <input
                      id="edit-promo-pct"
                      name="discountPercent"
                      type="number"
                      min={1}
                      max={100}
                      defaultValue={p.discountKind === "PERCENT" ? p.discountValue : 10}
                    />
                  </div>
                  <div className="admin-field admin-field-narrow">
                    <label htmlFor="edit-promo-fix">Скидка BYN (если тип «фикс»)</label>
                    <input
                      id="edit-promo-fix"
                      name="discountFixedMajor"
                      type="number"
                      min={0}
                      step={0.01}
                      defaultValue={
                        p.discountKind === "FIXED_CENTS" ? minorToMajorNumber(p.discountValue) : 5
                      }
                    />
                  </div>
                </div>
                <div className="admin-field admin-field-narrow">
                  <label htmlFor="edit-promo-max">Лимит активаций (пусто = ∞)</label>
                  <input
                    id="edit-promo-max"
                    name="maxUses"
                    type="number"
                    min={1}
                    placeholder="∞"
                    defaultValue={p.maxUses ?? ""}
                  />
                </div>
                <div className="admin-row admin-row--modal">
                  <div className="admin-field">
                    <label htmlFor="edit-promo-vf">Действует с</label>
                    <input
                      id="edit-promo-vf"
                      name="validFrom"
                      type="datetime-local"
                      defaultValue={p.validFrom ? isoToDatetimeLocal(p.validFrom) : ""}
                    />
                  </div>
                  <div className="admin-field">
                    <label htmlFor="edit-promo-vu">Действует до</label>
                    <input
                      id="edit-promo-vu"
                      name="validUntil"
                      type="datetime-local"
                      defaultValue={p.validUntil ? isoToDatetimeLocal(p.validUntil) : ""}
                    />
                  </div>
                </div>
                <label className="admin-check admin-check--modal">
                  <input type="checkbox" name="active" defaultChecked={p.active} />
                  Активен
                </label>
                <p className="admin-hint admin-hint--tight">
                  Занято заявок (PENDING+PAID): <span className="mono">{p.reservedOrders}</span>
                </p>
                <div className="admin-modal-actions">
                  <button type="button" className="btn btn-secondary" onClick={() => setModal({ type: "none" })}>
                    Отмена
                  </button>
                  <button type="submit" className="btn" disabled={loading}>
                    Сохранить
                  </button>
                </div>
              </form>
            );
          })()}
        </AdminModalFrame>
      ) : null}

      {modal.type === "slot-single" ? (
        <AdminModalFrame title="Новый сеанс" onClose={() => setModal({ type: "none" })}>
          <form
            key={`slot-single-${selectedDate}`}
            onSubmit={(e) => void onNewSlot(e)}
            className="admin-modal-form"
          >
            <p className="admin-hint admin-hint--tight">
              Суммы в BYN как на сайте (58 = 58,00); в API уходят копейки. Базовая цена в БД = взрослый.
            </p>
            <div className="admin-row admin-row--modal">
              <div className="admin-field">
                <label>Название</label>
                <input name="title" required placeholder="Сеанс" />
              </div>
              <div className="admin-field">
                <label>Дата и время</label>
                <input
                  name="startsAt"
                  type="datetime-local"
                  required
                  defaultValue={`${selectedDate}T10:00`}
                />
              </div>
            </div>
            <div className="admin-row admin-row--modal">
              <div className="admin-field admin-field-narrow">
                <label>Витрина / канал продажи</label>
                <select name="kind" defaultValue={NEBO_REKA_SLOT_KIND} required>
                  {SLOT_KIND_CHOICES.map((k) => (
                    <option key={k} value={k}>
                      {slotSalesChannelLabel(k)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="admin-field admin-field-narrow">
                <label>Лимит мест</label>
                <input name="capacity" type="number" min={1} defaultValue={1000} placeholder="∞" />
              </div>
              <div className="admin-field admin-field-narrow">
                <label>Валюта</label>
                <input name="currency" defaultValue="BYN" maxLength={8} />
              </div>
            </div>
            <div className="admin-row admin-row--modal">
              <div className="admin-field admin-field-narrow">
                <label>Взрослый, BYN</label>
                <input name="priceAdultCents" type="number" min={0} step={0.01} defaultValue={58} />
              </div>
              <div className="admin-field admin-field-narrow">
                <label>Детский, BYN</label>
                <input name="priceChildCents" type="number" min={0} step={0.01} defaultValue={30} />
              </div>
              <div className="admin-field admin-field-narrow">
                <label>Льготный, BYN</label>
                <input name="priceConcessionCents" type="number" min={0} step={0.01} defaultValue={30} />
              </div>
            </div>
            <div className="admin-modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setModal({ type: "none" })}>
                Отмена
              </button>
              <button type="submit" className="btn" disabled={loading}>
                Создать
              </button>
            </div>
          </form>
        </AdminModalFrame>
      ) : null}

      {modal.type === "slot-night" ? (
        <AdminModalFrame title="Новый сеанс Night of Museums" onClose={() => setModal({ type: "none" })}>
          <form
            key={`slot-night-${selectedDate}`}
            onSubmit={(e) => void onNewNightSlot(e)}
            className="admin-modal-form"
          >
            <p className="admin-hint admin-hint--tight">
              Создаётся один слот с витриной <span className="mono">{NIGHT_OF_MUSEUMS_SLOT_KIND}</span>. Диапазон
              времени сохраняется в названии, цена единая (стандартная) для всех типов билетов. Через полночь укажите
              конец как <span className="mono">00:00</span> (например <span className="mono">21:00</span>–
              <span className="mono">00:00</span>).
            </p>
            <div className="admin-row admin-row--modal">
              <div className="admin-field admin-field-narrow">
                <label htmlFor="night-date">Дата</label>
                <input id="night-date" name="nightDate" type="date" defaultValue={selectedDate} required />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="night-from">С</label>
                <input id="night-from" name="nightFrom" type="time" step={60} defaultValue="19:00" required />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="night-to">По</label>
                <input id="night-to" name="nightTo" type="time" step={60} defaultValue="23:00" required />
              </div>
            </div>
            <div className="admin-row admin-row--modal">
              <div className="admin-field admin-field-narrow">
                <label htmlFor="night-price">Стандартный билет, BYN</label>
                <input
                  id="night-price"
                  name="nightPriceMajor"
                  type="number"
                  min={0}
                  step={0.01}
                  defaultValue={58}
                  required
                />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="night-capacity">Лимит мест</label>
                <input
                  id="night-capacity"
                  name="nightCapacity"
                  type="number"
                  min={1}
                  defaultValue={1000}
                  placeholder="∞"
                />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="night-currency">Валюта</label>
                <input id="night-currency" name="nightCurrency" defaultValue="BYN" maxLength={8} />
              </div>
            </div>
            <div className="admin-modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setModal({ type: "none" })}>
                Отмена
              </button>
              <button type="submit" className="btn" disabled={loading}>
                Создать
              </button>
            </div>
          </form>
        </AdminModalFrame>
      ) : null}

      {modal.type === "slot-belye-nochi" ? (
        <AdminModalFrame title="Новый сеанс «Белые ночи 18+»" onClose={() => setModal({ type: "none" })}>
          <form
            key={`slot-belye-nochi-${selectedDate}`}
            onSubmit={(e) => void onNewBelyeNochiSlot(e)}
            className="admin-modal-form"
          >
            <p className="admin-hint admin-hint--tight">
              Создаётся один слот с витриной <span className="mono">{BELYE_NOCHI_18_SLOT_KIND}</span>. В названии
              сохраняется диапазон времени (например <span className="mono">22:00</span>–
              <span className="mono">03:00</span>). Страница покупки:{" "}
              <a href="/belye-nochi-18" target="_blank" rel="noreferrer">
                /belye-nochi-18
              </a>
              .
            </p>
            <div className="admin-row admin-row--modal">
              <div className="admin-field admin-field-narrow">
                <label htmlFor="belye-date">Дата</label>
                <input
                  id="belye-date"
                  name="belyeDate"
                  type="date"
                  defaultValue={selectedDate || "2026-06-27"}
                  required
                />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="belye-from">С</label>
                <input id="belye-from" name="belyeFrom" type="time" step={60} defaultValue="22:00" required />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="belye-to">По</label>
                <input id="belye-to" name="belyeTo" type="time" step={60} defaultValue="03:00" required />
              </div>
            </div>
            <div className="admin-row admin-row--modal">
              <div className="admin-field admin-field-narrow">
                <label htmlFor="belye-price">Стандартный билет, BYN</label>
                <input
                  id="belye-price"
                  name="belyePriceMajor"
                  type="number"
                  min={0}
                  step={0.01}
                  defaultValue={50}
                  required
                />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="belye-capacity">Лимит мест</label>
                <input
                  id="belye-capacity"
                  name="belyeCapacity"
                  type="number"
                  min={1}
                  defaultValue={1000}
                  placeholder="∞"
                />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="belye-currency">Валюта</label>
                <input id="belye-currency" name="belyeCurrency" defaultValue="BYN" maxLength={8} />
              </div>
            </div>
            <div className="admin-modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setModal({ type: "none" })}>
                Отмена
              </button>
              <button type="submit" className="btn" disabled={loading}>
                Создать
              </button>
            </div>
          </form>
        </AdminModalFrame>
      ) : null}

      {modal.type === "slot-edit" && slotsData ? (
        <AdminModalFrame
          size="wide"
          title="Редактирование сеанса"
          onClose={() => setModal({ type: "none" })}
        >
          {(() => {
            const s = modal.slot;
            return (
              <form
                key={`slot-edit-${s.id}`}
                className="admin-modal-form"
                onSubmit={(e) => void saveSlotFromForm(e, s.id)}
              >
                {isConcertSlotKind(s.kind) ? (
                  <div className="admin-field admin-field--full">
                    <button
                      type="button"
                      className="btn btn-success"
                      style={{ width: "100%" }}
                      onClick={() => setModal({ type: "vivaldi-seats", slot: s, mode: "invite" })}
                    >
                      Выдать пригласительный
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ width: "100%", marginTop: "0.5rem" }}
                      onClick={() => setModal({ type: "vivaldi-seats", slot: s, mode: "sale" })}
                    >
                      Открыть или закрыть места
                    </button>
                    <p className="admin-hint admin-hint--tight" style={{ marginTop: "0.35rem" }}>
                      Открывает схему зала. Билет можно сохранить на компьютер или отправить на почту. Оплаты нет, место снимается с продажи.
                    </p>
                  </div>
                ) : null}
                {s.kind === DOM_ROZHDESTVA_SLOT_KIND ? (
                  <div className="admin-field admin-field--full">
                    <button
                      type="button"
                      className="btn btn-success"
                      style={{ width: "100%" }}
                      onClick={() => setModal({ type: "dom-invite", slot: s })}
                    >
                      Выдать пригласительный
                    </button>
                    <p className="admin-hint admin-hint--tight" style={{ marginTop: "0.35rem" }}>
                      Билет без оплаты. Занимает одно место из лимита сеанса. Письмо или PDF на компьютер.
                    </p>
                  </div>
                ) : null}
                {s.kind === GARDENS_OF_DREAMS_SLOT_KIND ? (
                  <div className="admin-field admin-field--full">
                    <button
                      type="button"
                      className="btn btn-success"
                      style={{ width: "100%" }}
                      onClick={() => setModal({ type: "gardens-seat-sales", slot: s })}
                    >
                      Открыть места
                    </button>
                    <p className="admin-hint admin-hint--tight" style={{ marginTop: "0.35rem" }}>
                      Серое место сразу открывается в продажу. Цветное свободное можно закрыть. Кнопка «Сохранить» не нужна.
                    </p>
                  </div>
                ) : null}
                <p className="admin-hint admin-hint--tight mono">id: {s.id}</p>
                <p className="admin-hint admin-hint--tight">
                  {slotSalesChannelLabel(s.kind)}
                  {storefrontPageHref(s.kind) ?
                    <>
                      {" · "}
                      <a href={storefrontPageHref(s.kind)!} target="_blank" rel="noreferrer">
                        витрина {storefrontPageHref(s.kind)}
                      </a>
                    </>
                  : <span className="mono">kind: {s.kind}</span>}
                </p>
                <p className="admin-hint admin-hint--tight">Часовой пояс: {slotsData.timezone}</p>
                <div className="admin-row admin-row--modal">
                  <div className="admin-field admin-field-narrow">
                    <label htmlFor="edit-slot-date">Дата</label>
                    <input
                      id="edit-slot-date"
                      name="slotDate"
                      type="date"
                      required
                      defaultValue={s.dateKey}
                    />
                  </div>
                  <div className="admin-field admin-field-narrow">
                    <label htmlFor="edit-slot-time">Время</label>
                    <input
                      id="edit-slot-time"
                      name="slotTime"
                      type="time"
                      step={60}
                      required
                      defaultValue={isoToTimeLocalHHmm(s.startsAt)}
                    />
                  </div>
                  <div className="admin-field">
                    <label htmlFor="edit-slot-title">Название</label>
                    <input id="edit-slot-title" name="title" required defaultValue={s.title} />
                  </div>
                </div>
                <div className="admin-field admin-field--full">
                  <label>Цены, BYN</label>
                  <div className="price-grid price-grid--modal">
                    {isGatsbySlotKind(s.kind) ? (
                      <>
                        <span className="admin-muted-text">Dress-code</span>
                        <input
                          name="priceConcessionCents"
                          type="number"
                          min={0}
                          step={0.01}
                          placeholder="—"
                          defaultValue={
                            s.priceConcessionCents != null ?
                              minorToMajorNumber(s.priceConcessionCents)
                            : ""
                          }
                        />
                        <span className="admin-muted-text">Стандарт</span>
                        <input
                          name="priceAdultCents"
                          type="number"
                          min={0}
                          step={0.01}
                          placeholder="—"
                          defaultValue={
                            s.priceAdultCents != null ? minorToMajorNumber(s.priceAdultCents) : ""
                          }
                        />
                      </>
                    ) : (
                      <>
                    <span className="admin-muted-text">Взр.</span>
                    <input
                      name="priceAdultCents"
                      type="number"
                      min={0}
                      step={0.01}
                      placeholder="—"
                      defaultValue={
                        s.priceAdultCents != null ? minorToMajorNumber(s.priceAdultCents) : ""
                      }
                    />
                    <span className="admin-muted-text">Дет.</span>
                    <input
                      name="priceChildCents"
                      type="number"
                      min={0}
                      step={0.01}
                      placeholder="—"
                      defaultValue={
                        s.priceChildCents != null ? minorToMajorNumber(s.priceChildCents) : ""
                      }
                    />
                    <span className="admin-muted-text">Льг.</span>
                    <input
                      name="priceConcessionCents"
                      type="number"
                      min={0}
                      step={0.01}
                      placeholder="—"
                      defaultValue={
                        s.priceConcessionCents != null ?
                          minorToMajorNumber(s.priceConcessionCents)
                        : ""
                      }
                    />
                      </>
                    )}
                  </div>
                </div>
                <div className="admin-row admin-row--modal">
                  <div className="admin-field admin-field-narrow">
                    <label htmlFor="edit-slot-kind">Витрина / канал продажи</label>
                    <select id="edit-slot-kind" name="kind" defaultValue={s.kind} required>
                      {SLOT_KIND_CHOICES.map((k) => (
                        <option key={k} value={k}>
                          {slotSalesChannelLabel(k)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="admin-field admin-field-narrow">
                    <label htmlFor="edit-slot-cap">Лимит мест</label>
                    <input
                      id="edit-slot-cap"
                      name="capacity"
                      type="number"
                      min={1}
                      placeholder="∞"
                      defaultValue={s.capacity ?? ""}
                    />
                  </div>
                  <div className="admin-field admin-field--grow admin-field--check">
                    <label className="admin-check admin-check--modal">
                      <input type="checkbox" name="active" defaultChecked={s.active} />
                      Сеанс активен (виден на сайте)
                    </label>
                    {s.kind === DOM_ROZHDESTVA_SLOT_KIND ? (
                      <label className="admin-check admin-check--modal">
                        <input
                          type="checkbox"
                          name="registrationOpen"
                          defaultChecked={s.registrationOpen !== false}
                        />
                        Открыт для регистрации печатных билетов
                      </label>
                    ) : null}
                    {s.kind === DOM_ROZHDESTVA_SLOT_KIND ? (
                      <label className="admin-check admin-check--modal">
                        <input type="checkbox" name="salesOpen" defaultChecked={s.salesOpen !== false} />
                        Продажи открыты (витрина и оформление)
                      </label>
                    ) : null}
                  </div>
                </div>
                {s.kind === DOM_ROZHDESTVA_SLOT_KIND ? (
                  <div className="admin-row admin-row--modal">
                    <div className="admin-field admin-field--grow">
                      <label htmlFor="edit-slot-ticketpro">ID мероприятия в Ticketpro</label>
                      <input
                        id="edit-slot-ticketpro"
                        name="ticketproEventId"
                        type="text"
                        placeholder="ID из кабинета Ticketpro"
                        defaultValue={s.ticketproEventId ?? ""}
                      />
                    </div>
                  </div>
                ) : null}
                <div className="admin-modal-actions admin-modal-actions--split">
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={loading}
                    onClick={() => void deleteSlot(s.id)}
                  >
                    Удалить
                  </button>
                  <div className="admin-modal-actions__end">
                    <button type="button" className="btn btn-secondary" onClick={() => setModal({ type: "none" })}>
                      Отмена
                    </button>
                    <button type="submit" className="btn" disabled={loading}>
                      Сохранить
                    </button>
                  </div>
                </div>
              </form>
            );
          })()}
        </AdminModalFrame>
      ) : null}

      {modal.type === "vivaldi-seats" ? (
        <AdminModalFrame
          size="wide"
          title={`${slotSalesChannelLabel(modal.slot.kind)} — схема зала`}
          onClose={() => setModal({ type: "none" })}
        >
          <VivaldiSeatStaff
            slotId={modal.slot.id}
            slotTitle={modal.slot.title}
            initialMode={modal.mode}
            hall={hallEventByKind(modal.slot.kind) != null}
            onClose={() => setModal({ type: "none" })}
          />
        </AdminModalFrame>
      ) : null}

      {modal.type === "dom-invite" ? (
        <AdminModalFrame
          title="Дом Рождества — пригласительный"
          onClose={() => setModal({ type: "none" })}
        >
          <DomRozhdestvaInvite
            slotId={modal.slot.id}
            slotTitle={modal.slot.title}
            onClose={() => setModal({ type: "none" })}
          />
        </AdminModalFrame>
      ) : null}

      {modal.type === "gardens-seat-sales" ? (
        <AdminModalFrame
          size="wide"
          title="Сады сновидений — места в продаже"
          onClose={() => setModal({ type: "none" })}
        >
          <GardensSeatSalesEditor
            slotId={modal.slot.id}
            slotTitle={modal.slot.title}
            onClose={() => setModal({ type: "none" })}
          />
        </AdminModalFrame>
      ) : null}

      {modal.type === "slot-bulk" && slotsData ? (
        <AdminModalFrame title="Группа сеансов на день" onClose={() => setModal({ type: "none" })}>
          <form key={`bulk-${selectedDate}`} onSubmit={(e) => void onBulkDay(e)} className="admin-modal-form">
            <p className="admin-hint admin-hint--tight">
              Один слот на каждый час от «с» до «по» включительно. Часовой пояс:{" "}
              <span className="mono">{slotsData.timezone}</span>. Цены — в BYN.
            </p>
            <div className="admin-row admin-row--modal">
              <div className="admin-field admin-field-narrow">
                <label htmlFor="bulk-date">Дата</label>
                <input
                  id="bulk-date"
                  name="bulkDate"
                  type="date"
                  className="admin-date-input"
                  defaultValue={selectedDate}
                  required
                />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="bulk-first-hour">С часа</label>
                <input
                  id="bulk-first-hour"
                  name="bulkFirstHour"
                  type="number"
                  min={0}
                  max={23}
                  defaultValue={10}
                  required
                />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="bulk-last-hour">По час</label>
                <input
                  id="bulk-last-hour"
                  name="bulkLastHour"
                  type="number"
                  min={0}
                  max={23}
                  defaultValue={19}
                  required
                />
              </div>
              <div className="admin-field">
                <label htmlFor="bulk-title">Название</label>
                <input id="bulk-title" name="bulkTitle" required placeholder="Экскурсия" />
              </div>
            </div>
            <div className="admin-row admin-row--modal">
              <div className="admin-field admin-field-narrow">
                <label htmlFor="bulk-kind">Витрина / канал продажи</label>
                <select id="bulk-kind" name="bulkKind" defaultValue={NEBO_REKA_SLOT_KIND} required>
                  {SLOT_KIND_CHOICES.map((k) => (
                    <option key={k} value={k}>
                      {slotSalesChannelLabel(k)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="bulk-cap">Лимит мест</label>
                <input
                  id="bulk-cap"
                  name="bulkCapacity"
                  type="number"
                  min={1}
                  defaultValue={1000}
                  placeholder="∞"
                />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="bulk-cur">Валюта</label>
                <input id="bulk-cur" name="bulkCurrency" defaultValue="BYN" maxLength={8} />
              </div>
            </div>
            <div className="admin-row admin-row--modal">
              <div className="admin-field admin-field-narrow">
                <label htmlFor="bulk-pa">Взрослый, BYN</label>
                <input
                  id="bulk-pa"
                  name="bulkPriceAdultCents"
                  type="number"
                  min={0}
                  step={0.01}
                  defaultValue={58}
                />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="bulk-pc">Детский, BYN</label>
                <input
                  id="bulk-pc"
                  name="bulkPriceChildCents"
                  type="number"
                  min={0}
                  step={0.01}
                  defaultValue={30}
                />
              </div>
              <div className="admin-field admin-field-narrow">
                <label htmlFor="bulk-pco">Льготный, BYN</label>
                <input
                  id="bulk-pco"
                  name="bulkPriceConcessionCents"
                  type="number"
                  min={0}
                  step={0.01}
                  defaultValue={30}
                />
              </div>
            </div>
            <label className="admin-check admin-check--modal">
              <input type="checkbox" name="bulkSkipExisting" defaultChecked />
              Не создавать, если на это время уже есть сеанс
            </label>
            <div className="admin-modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setModal({ type: "none" })}>
                Отмена
              </button>
              <button type="submit" className="btn" disabled={loading}>
                Создать слоты
              </button>
            </div>
          </form>
        </AdminModalFrame>
      ) : null}
    </div>
  );
}
