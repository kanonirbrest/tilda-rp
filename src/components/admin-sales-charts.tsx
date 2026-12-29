"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AdminDateRangeField } from "@/components/admin/date-field";
import { AdminLoadingOverlay } from "@/components/admin/loading-overlay";
import {
  formatDateKeyShort,
  formatDateRangeLabel,
  parseYmd,
  todayDateKey,
  toYmd,
} from "@/components/admin/date-utils";
import {
  DOM_ROZHDESTVA_SALES_OPENS,
  listDomRozhdestvaSessions,
} from "@/lib/dom-rozhdestva/schedule";
import { GATSBY_EVENT, isGatsbySlotKind } from "@/lib/gatsby/event";
import { SYMPHONY_EVENT } from "@/lib/hall/events";
import { formatMinorUnits } from "@/lib/money";
import { DOM_ROZHDESTVA_SLOT_KIND } from "@/lib/slot-kind";
import {
  Banknote,
  BarChart3,
  CalendarDays,
  ExternalLink,
  LineChart,
  RefreshCw,
  ShoppingBag,
  Ticket,
  TrendingUp,
} from "lucide-react";

type SalesDailyPoint = {
  date: string;
  adult: number;
  child: number;
  concession: number;
  group: number;
  unknown: number;
  total: number;
  paidCents: number;
  groupCents: number;
  refundedCents: number;
  netCents: number;
  cumulativeTotal: number;
  cumulativeNetCents: number;
};

type SalesDailyResponse = {
  timezone: string;
  dateFrom: string;
  dateTo: string;
  dateBy: "purchase" | "slot";
  slotKind: string;
  currency: string;
  days: SalesDailyPoint[];
  totals: {
    adult: number;
    child: number;
    concession: number;
    group: number;
    unknown: number;
    total: number;
    paidCents: number;
    groupCents: number;
    refundedCents: number;
    netCents: number;
  };
  peak: { date: string; total: number; netCents: number } | null;
};

type ChartsPeriod = "storefront" | "week" | "custom";
type ChartsDateBy = "purchase" | "slot";

type ChartEventOption = {
  kind: string;
  label: string;
  shortLabel: string;
  href: string;
  /** Дата разового события (для многодневного Дома Рождества не задаётся). */
  eventDate?: string;
};

const CHART_EVENTS: ChartEventOption[] = [
  {
    kind: DOM_ROZHDESTVA_SLOT_KIND,
    label: "Дом Рождества",
    shortLabel: "Дом Рождества",
    href: "/dom-rozhdestva",
  },
  {
    kind: SYMPHONY_EVENT.kind,
    label: "Симфонический оркестр",
    shortLabel: "Симфонический",
    href: SYMPHONY_EVENT.path,
    eventDate: SYMPHONY_EVENT.date,
  },
  {
    kind: GATSBY_EVENT.kind,
    label: "Ночь в стиле Гэтсби",
    shortLabel: "Гэтсби",
    href: GATSBY_EVENT.path,
    eventDate: GATSBY_EVENT.date,
  },
];

function resolveChartKind(kind: string | undefined): string {
  if (kind && CHART_EVENTS.some((item) => item.kind === kind)) return kind;
  return DOM_ROZHDESTVA_SLOT_KIND;
}

type TicketSeriesKey = "adult" | "child" | "concession" | "group" | "unknown";
type TicketSeriesItem = { key: TicketSeriesKey; label: string; color: string };

const TICKET_SERIES: TicketSeriesItem[] = [
  { key: "adult", label: "Взрослый", color: "#c4a35a" },
  { key: "child", label: "Детский", color: "#7dd3fc" },
  { key: "concession", label: "Льготный", color: "#c4b5fd" },
  { key: "group", label: "Групповой", color: "#4ade80" },
  { key: "unknown", label: "Без типа", color: "#8b92a8" },
];

const GATSBY_TICKET_SERIES: TicketSeriesItem[] = [
  { key: "concession", label: "Dress-code Гэтсби", color: "#c4b5fd" },
  { key: "adult", label: "Стандарт", color: "#c4a35a" },
  { key: "group", label: "Групповой", color: "#4ade80" },
  { key: "unknown", label: "Без типа", color: "#8b92a8" },
];

function ticketSeriesForKind(kind: string): TicketSeriesItem[] {
  return isGatsbySlotKind(kind) ? GATSBY_TICKET_SERIES : TICKET_SERIES;
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const dt = parseYmd(dateKey);
  if (!dt) return dateKey;
  dt.setDate(dt.getDate() + deltaDays);
  return toYmd(dt);
}

function formatDateKeyLong(dateKey: string): string {
  const dt = parseYmd(dateKey);
  if (!dt) return dateKey;
  return dt.toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "long",
    weekday: "short",
  });
}

function tickInterval(count: number): number {
  if (count <= 12) return 0;
  return Math.ceil(count / 12) - 1;
}

async function apiFetch<T>(path: string): Promise<T> {
  const r = await fetch(path, { credentials: "include", headers: { Accept: "application/json" } });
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
      : r.status === 404 ? "NOT_FOUND"
      : `HTTP ${r.status}`;
    throw new Error(msg || `HTTP ${r.status}`);
  }
  if (json == null || typeof json !== "object") {
    throw new Error("BAD_RESPONSE");
  }
  return json as T;
}

type SalesFallbackDay = {
  date: string;
  adult: number;
  child: number;
  concession: number;
  group?: number;
  unknown: number;
  total: number;
  paidCents?: number;
  groupCents?: number;
  refundedCents?: number;
  netCents?: number;
};

type SalesFallback = {
  timezone: string;
  date?: string;
  dateFrom?: string;
  dateTo?: string;
  sold: {
    adult: number;
    child: number;
    concession: number;
    group?: number;
    unknown: number;
    total: number;
  };
  revenue?: {
    currency: string;
    paidCents: number;
    groupCents?: number;
    refundedCents: number;
    netCents: number;
  }[];
  byDay?: SalesFallbackDay[];
};

function defaultStorefrontRange(
  event: ChartEventOption,
  dateBy: ChartsDateBy,
): { from: string; to: string } {
  if (event.eventDate) {
    if (dateBy === "purchase") {
      const today = todayDateKey();
      const from = DOM_ROZHDESTVA_SALES_OPENS.date;
      const to = today < event.eventDate ? today : event.eventDate;
      return from <= to ? { from, to } : { from, to: from };
    }
    return { from: event.eventDate, to: event.eventDate };
  }
  const dates = listDomRozhdestvaSessions().map((session) => session.date);
  let first = dates[0] ?? DOM_ROZHDESTVA_SALES_OPENS.date;
  let last = first;
  for (const date of dates) {
    if (date < first) first = date;
    if (date > last) last = date;
  }
  if (dateBy === "purchase") {
    const today = todayDateKey();
    const from = DOM_ROZHDESTVA_SALES_OPENS.date;
    const to = today < last ? today : last;
    return from <= to ? { from, to } : { from, to: from };
  }
  return { from: first, to: last };
}

function withCumulative(days: SalesFallbackDay[]): SalesDailyPoint[] {
  let cumulativeTotal = 0;
  let cumulativeNetCents = 0;
  return days.map((day) => {
    const netCents = day.netCents ?? 0;
    cumulativeTotal += day.total;
    cumulativeNetCents += netCents;
    return {
      date: day.date,
      adult: day.adult,
      child: day.child,
      concession: day.concession,
      group: day.group ?? 0,
      unknown: day.unknown,
      total: day.total,
      paidCents: day.paidCents ?? 0,
      groupCents: day.groupCents ?? 0,
      refundedCents: day.refundedCents ?? 0,
      netCents,
      cumulativeTotal,
      cumulativeNetCents,
    };
  });
}

function peakFromDays(days: SalesDailyPoint[]): SalesDailyResponse["peak"] {
  let peak: SalesDailyResponse["peak"] = null;
  for (const day of days) {
    if (day.total <= 0) continue;
    if (
      peak == null ||
      day.total > peak.total ||
      (day.total === peak.total && day.netCents > peak.netCents)
    ) {
      peak = { date: day.date, total: day.total, netCents: day.netCents };
    }
  }
  return peak;
}

function fromSalesFallback(
  sales: SalesFallback,
  range: { from: string; to: string },
  dateBy: ChartsDateBy,
  slotKind: string,
): SalesDailyResponse {
  const revenue = sales.revenue?.[0];
  const days = withCumulative(sales.byDay ?? []);
  return {
    timezone: sales.timezone,
    dateFrom: sales.dateFrom ?? sales.date ?? range.from,
    dateTo: sales.dateTo ?? sales.date ?? range.to,
    dateBy,
    slotKind,
    currency: revenue?.currency ?? "BYN",
    days,
    totals: {
      adult: sales.sold.adult,
      child: sales.sold.child,
      concession: sales.sold.concession,
      group: sales.sold.group ?? 0,
      unknown: sales.sold.unknown,
      total: sales.sold.total,
      paidCents: revenue?.paidCents ?? 0,
      groupCents: revenue?.groupCents ?? 0,
      refundedCents: revenue?.refundedCents ?? 0,
      netCents: revenue?.netCents ?? 0,
    },
    peak: peakFromDays(days),
  };
}

type ChartRow = SalesDailyPoint & { label: string; netMajor: number; cumulativeNetMajor: number };

function TicketsTooltip({
  active,
  payload,
  series,
}: {
  active?: boolean;
  payload?: { payload: ChartRow }[];
  series: TicketSeriesItem[];
}) {
  if (!active || !payload?.[0]) return null;
  const row = payload[0].payload;
  const parts = series
    .filter((item) => row[item.key] > 0)
    .map((item) => `${item.label} ${row[item.key]}`);
  return (
    <div className="admin-chart-tip">
      <p className="admin-chart-tip__date">{formatDateKeyLong(row.date)}</p>
      <p className="admin-chart-tip__value">
        {row.total} {ticketWord(row.total)}
      </p>
      {parts.length > 0 ? <p className="admin-chart-tip__sub">{parts.join(" · ")}</p> : null}
      <p className="admin-chart-tip__sub">накопительно {row.cumulativeTotal}</p>
    </div>
  );
}

function MoneyTooltip({
  active,
  payload,
  currency,
}: {
  active?: boolean;
  payload?: { payload: ChartRow }[];
  currency: string;
}) {
  if (!active || !payload?.[0]) return null;
  const row = payload[0].payload;
  return (
    <div className="admin-chart-tip">
      <p className="admin-chart-tip__date">{formatDateKeyLong(row.date)}</p>
      <p className="admin-chart-tip__value">{formatMinorUnits(row.netCents, currency)}</p>
      {row.refundedCents > 0 ?
        <p className="admin-chart-tip__sub">
          возвраты {formatMinorUnits(row.refundedCents, currency)}
        </p>
      : null}
      <p className="admin-chart-tip__sub">
        накопительно {formatMinorUnits(row.cumulativeNetCents, currency)}
      </p>
    </div>
  );
}

function ruPlural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

function ticketWord(n: number): string {
  return ruPlural(n, "билет", "билета", "билетов");
}

const GRID = "rgba(42, 48, 64, 0.9)";
const AXIS = "#8b92a8";
const CUMULATIVE = "#fb7185";

export function AdminSalesCharts({ initialKind }: { initialKind?: string } = {}) {
  const [kind, setKind] = useState<string>(() => resolveChartKind(initialKind));
  const [dateBy, setDateBy] = useState<ChartsDateBy>("purchase");
  const [period, setPeriod] = useState<ChartsPeriod>("storefront");
  const [from, setFrom] = useState(() => shiftDateKey(todayDateKey(), -6));
  const [to, setTo] = useState(todayDateKey);
  const [data, setData] = useState<SalesDailyResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [emptyDays, setEmptyDays] = useState(false);

  useEffect(() => {
    if (initialKind) {
      setKind(resolveChartKind(initialKind));
    }
  }, [initialKind]);

  const activeEvent = useMemo(
    () => CHART_EVENTS.find((item) => item.kind === kind) ?? CHART_EVENTS[0]!,
    [kind],
  );
  const ticketSeries = useMemo(() => ticketSeriesForKind(kind), [kind]);

  const queryRange = useMemo(() => {
    if (period === "storefront") return null;
    if (period === "week") {
      const end = todayDateKey();
      return { from: shiftDateKey(end, -6), to: end };
    }
    if (!from || !to) return null;
    return from <= to ? { from, to } : { from: to, to: from };
  }, [period, from, to]);

  const load = useCallback(async () => {
    setLoading(true);
    setErr("");
    const range = queryRange ?? defaultStorefrontRange(activeEvent, dateBy);
    try {
      const dailyQ = new URLSearchParams({
        kind: activeEvent.kind,
        dateBy,
        from: range.from,
        to: range.to,
      });
      try {
        const next = await apiFetch<SalesDailyResponse>(`/api/admin/stats/sales-daily?${dailyQ}`);
        if (Array.isArray(next.days)) {
          setData(next);
          return;
        }
      } catch {
        /* Локально админ-API проксируется на прод, пока нового эндпоинта там нет. */
      }
      const sales = await apiFetch<SalesFallback>(
        `/api/admin/stats/sales?${new URLSearchParams({
          kind: activeEvent.kind,
          dateBy,
          from: range.from,
          to: range.to,
        })}`,
      );
      setData(fromSalesFallback(sales, range, dateBy, activeEvent.kind));
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [activeEvent, dateBy, queryRange]);

  useEffect(() => {
    void load();
  }, [load]);

  const chartRows = useMemo<ChartRow[]>(() => {
    if (!data) return [];
    return data.days.map((day) => ({
      ...day,
      label: formatDateKeyShort(day.date),
      netMajor: day.netCents / 100,
      cumulativeNetMajor: day.cumulativeNetCents / 100,
    }));
  }, [data]);

  const activeSeries = useMemo(
    () => ticketSeries.filter((series) => (data?.totals[series.key] ?? 0) > 0),
    [data, ticketSeries],
  );

  const tableRows = useMemo(() => {
    if (!data) return [];
    if (emptyDays) return data.days;
    return data.days.filter((day) => day.total > 0 || day.netCents > 0);
  }, [data, emptyDays]);

  const daysWithSales = data?.days.filter((day) => day.total > 0).length ?? 0;

  return (
    <section className="admin-panel admin-panel--tight" id="tab-charts" aria-label="Графики продаж">
      <AdminLoadingOverlay show={loading} />
      <div className="admin-filter-bar">
        <aside className="admin-filter-bar__mode">
          <p className="admin-filter-bar__kicker">Ось времени</p>
          <div className="admin-filter-mode" role="group" aria-label="Ось времени">
            <button type="button" aria-pressed={dateBy === "purchase"} onClick={() => setDateBy("purchase")}>
              <ShoppingBag size={15} strokeWidth={1.75} aria-hidden />
              Когда купили
            </button>
            <button type="button" aria-pressed={dateBy === "slot"} onClick={() => setDateBy("slot")}>
              <CalendarDays size={15} strokeWidth={1.75} aria-hidden />
              На какой день сеанс
            </button>
          </div>
          <p className="admin-filter-bar__mode-hint">
            {dateBy === "purchase" ?
              "Каждый день — сколько билетов оплатили в этот календарный день."
            : "Каждый день — сколько билетов продано на сеансы этого дня."}
          </p>
        </aside>

        <div className="admin-filter-bar__main">
          <div className="admin-filter-bar__top">
            <p className="admin-filter-bar__status">
              {[
                activeEvent.label,
                data ? data.timezone : null,
                data ? formatDateRangeLabel(data.dateFrom, data.dateTo) : loading ? "Загрузка…" : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <div className="admin-filter-bar__actions">
              <a className="admin-filter-link" href={activeEvent.href}>
                <ExternalLink size={14} strokeWidth={1.75} aria-hidden />
                Витрина
              </a>
              <button
                type="button"
                className={`admin-icon-btn${loading ? " is-loading" : ""}`}
                onClick={() => void load()}
                disabled={loading}
                aria-label="Обновить"
              >
                <RefreshCw size={15} strokeWidth={1.75} aria-hidden />
              </button>
            </div>
          </div>

          <div className="admin-filter-bar__grid">
            <div className="admin-filter-field admin-filter-field--wide">
              <span className="admin-filter-label">Событие</span>
              <div className="admin-seg" role="group" aria-label="Событие">
                {CHART_EVENTS.map((item) => (
                  <button
                    key={item.kind}
                    type="button"
                    aria-pressed={kind === item.kind}
                    onClick={() => setKind(item.kind)}
                  >
                    {item.shortLabel}
                  </button>
                ))}
              </div>
            </div>

            <div className="admin-filter-field admin-filter-field--wide">
              <span className="admin-filter-label">Период</span>
              <div className="admin-seg" role="group" aria-label="Период">
                <button
                  type="button"
                  aria-pressed={period === "storefront"}
                  onClick={() => setPeriod("storefront")}
                >
                  Вся витрина
                </button>
                <button type="button" aria-pressed={period === "week"} onClick={() => setPeriod("week")}>
                  7 дней
                </button>
                <button
                  type="button"
                  aria-pressed={period === "custom"}
                  onClick={() => setPeriod("custom")}
                >
                  Свой
                </button>
              </div>
            </div>

            {period === "custom" ? (
              <div className="admin-filter-field admin-filter-field--dates">
                <span className="admin-filter-label">Диапазон дат</span>
                <div className="admin-filter-date-row">
                  <AdminDateRangeField from={from} to={to} onChange={(nextFrom, nextTo) => {
                    setFrom(nextFrom);
                    setTo(nextTo);
                  }} />
                </div>
              </div>
            ) : (
              <div className="admin-filter-field admin-filter-field--dates">
                <span className="admin-filter-label">
                  {period === "week" ? "Последние 7 дней" : "Период витрины"}
                </span>
                <p className="admin-filter-note">
                  {period === "week" ?
                    data ?
                      `${formatDateRangeLabel(data.dateFrom, data.dateTo)}, включая сегодня`
                    : "—"
                  : dateBy === "purchase" ?
                    "С открытия продаж до сегодня (не дальше последнего сеанса)"
                  : activeEvent.eventDate ?
                    `День события (${formatDateKeyShort(activeEvent.eventDate)})`
                  : "Все дни сеансов Дома Рождества"}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {err ? <div className="admin-alert admin-alert--err">{err}</div> : null}

      {!data ? (
        <div className="admin-empty admin-empty--compact">{loading ? "Загрузка…" : "Нет данных"}</div>
      ) : (
        <div className="admin-stats-panel">
          <div className="admin-stats-kpi">
            <div className="admin-stats-kpi__card admin-stats-kpi__card--primary">
              <div className="admin-stats-kpi__value">{data.totals.total}</div>
              <div className="admin-stats-kpi__label">
                <Ticket size={14} strokeWidth={1.75} aria-hidden />
                Продано билетов
              </div>
              <div className="admin-stats-kpi__sub mono">
                {daysWithSales} {ruPlural(daysWithSales, "день", "дня", "дней")} с продажами
              </div>
            </div>
            <div className="admin-stats-kpi__card">
              <div className="admin-stats-kpi__value admin-stats-kpi__value--money">
                {formatMinorUnits(data.totals.netCents, data.currency)}
              </div>
              <div className="admin-stats-kpi__label">
                <Banknote size={14} strokeWidth={1.75} aria-hidden />
                Сумма продаж
              </div>
              <div className="admin-stats-kpi__sub mono">
                оплачено {formatMinorUnits(data.totals.paidCents, data.currency)}
                {data.totals.groupCents > 0 ?
                  ` · групповые ${formatMinorUnits(data.totals.groupCents, data.currency)}`
                : ""}
                {data.totals.refundedCents > 0 ?
                  ` · возвраты ${formatMinorUnits(data.totals.refundedCents, data.currency)}`
                : ""}
              </div>
            </div>
            <div className="admin-stats-kpi__card">
              <div className="admin-stats-kpi__value">
                {data.peak ? data.peak.total : "—"}
              </div>
              <div className="admin-stats-kpi__label">
                <TrendingUp size={14} strokeWidth={1.75} aria-hidden />
                Пик за день
              </div>
              <div className="admin-stats-kpi__sub mono">
                {data.peak ?
                  `${formatDateKeyLong(data.peak.date)} · ${formatMinorUnits(data.peak.netCents, data.currency)}`
                : "Нет продаж"}
              </div>
            </div>
          </div>

          {chartRows.length === 0 ? (
            <p className="admin-stats-section__hint">
              Разбивка по дням появится после обновления сервера. Сейчас видны итоговые продажи за
              период.
            </p>
          ) : null}

          {chartRows.length > 0 ? (
          <>
          <section className="admin-stats-section" aria-label="Билеты по дням">
            <h3 className="admin-stats-section__title">
              <BarChart3 size={16} strokeWidth={1.75} aria-hidden />
              Билеты по дням
            </h3>
            <p className="admin-stats-section__hint">
              Столбики — продажи за день по типам. Линия — накопительный итог.
            </p>
            <div className="admin-chart">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartRows} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: AXIS, fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: GRID }}
                    interval={tickInterval(chartRows.length)}
                    minTickGap={8}
                  />
                  <YAxis
                    yAxisId="day"
                    allowDecimals={false}
                    tick={{ fill: AXIS, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={36}
                  />
                  <YAxis
                    yAxisId="cum"
                    orientation="right"
                    allowDecimals={false}
                    tick={{ fill: AXIS, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={40}
                  />
                  <Tooltip content={<TicketsTooltip series={ticketSeries} />} />
                  <Legend
                    wrapperStyle={{ fontSize: 12, color: AXIS }}
                    formatter={(value) => <span style={{ color: "#e8eaef" }}>{value}</span>}
                  />
                  {(activeSeries.length > 0 ? activeSeries : ticketSeries.slice(0, 3)).map((series) => (
                    <Bar
                      key={series.key}
                      yAxisId="day"
                      dataKey={series.key}
                      name={series.label}
                      stackId="tickets"
                      fill={series.color}
                      maxBarSize={28}
                      isAnimationActive={false}
                    />
                  ))}
                  <Line
                    yAxisId="cum"
                    type="monotone"
                    dataKey="cumulativeTotal"
                    name="Накопительно"
                    stroke={CUMULATIVE}
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="admin-stats-section" aria-label="Сумма продаж по дням">
            <h3 className="admin-stats-section__title">
              <LineChart size={16} strokeWidth={1.75} aria-hidden />
              Сумма продаж по дням
            </h3>
            <p className="admin-stats-section__hint">
              Столбики — деньги за день (оплата минус возвраты, плюс номинал групповых). Линия —
              накопительно.
            </p>
            <div className="admin-chart admin-chart--money">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartRows} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: AXIS, fontSize: 11 }}
                    tickLine={false}
                    axisLine={{ stroke: GRID }}
                    interval={tickInterval(chartRows.length)}
                    minTickGap={8}
                  />
                  <YAxis
                    yAxisId="day"
                    tick={{ fill: AXIS, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={48}
                  />
                  <YAxis
                    yAxisId="cum"
                    orientation="right"
                    tick={{ fill: AXIS, fontSize: 11 }}
                    tickLine={false}
                    axisLine={false}
                    width={52}
                  />
                  <Tooltip content={<MoneyTooltip currency={data.currency} />} />
                  <Legend
                    wrapperStyle={{ fontSize: 12 }}
                    formatter={(value) => <span style={{ color: "#e8eaef" }}>{value}</span>}
                  />
                  <Bar
                    yAxisId="day"
                    dataKey="netMajor"
                    name="За день, BYN"
                    fill="#c4a35a"
                    maxBarSize={28}
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="cum"
                    type="monotone"
                    dataKey="cumulativeNetMajor"
                    name="Накопительно, BYN"
                    stroke={CUMULATIVE}
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </section>
          </>
          ) : null}

          {chartRows.length > 0 ? (
          <section className="admin-stats-section" aria-label="Продажи по дням, таблица">
            <div className="admin-stats-section__head">
              <h3 className="admin-stats-section__title">
                <CalendarDays size={16} strokeWidth={1.75} aria-hidden />
                По дням
              </h3>
              <label className="admin-charts-toggle">
                <input
                  type="checkbox"
                  checked={emptyDays}
                  onChange={(e) => setEmptyDays(e.target.checked)}
                />
                Пустые дни
              </label>
            </div>
            {tableRows.length === 0 ? (
              <div className="admin-empty admin-empty--compact">Нет продаж за период</div>
            ) : (
              <div className="admin-stats-by-slot admin-stats-report">
                <table>
                  <thead>
                    <tr>
                      <th>День</th>
                      <th className="num">Билетов</th>
                      {activeSeries.map((series) => (
                        <th key={series.key} className="num">
                          {series.label}
                        </th>
                      ))}
                      <th className="num">Сумма</th>
                      <th className="num">Накопительно</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tableRows.map((row) => (
                      <tr key={row.date}>
                        <td className="admin-stats-row-title">{formatDateKeyLong(row.date)}</td>
                        <td className="num">{row.total}</td>
                        {activeSeries.map((series) => (
                          <td key={series.key} className="num">
                            {row[series.key] || "—"}
                          </td>
                        ))}
                        <td className="num">{formatMinorUnits(row.netCents, data.currency)}</td>
                        <td className="num">{row.cumulativeTotal}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="admin-stats-report__total">
                      <td className="admin-stats-row-title">Итого</td>
                      <td className="num">{data.totals.total}</td>
                      {activeSeries.map((series) => (
                        <td key={series.key} className="num">
                          {data.totals[series.key]}
                        </td>
                      ))}
                      <td className="num">{formatMinorUnits(data.totals.netCents, data.currency)}</td>
                      <td className="num">{data.totals.total}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>
          ) : null}
        </div>
      )}
    </section>
  );
}
