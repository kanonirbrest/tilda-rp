"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  SheetSlotStats,
  OccupancyResponse,
  OccupancySlot,
  OccupancyTotals,
  TicketproSlotStats,
} from "@/lib/admin-occupancy";

const REFRESH_MS = 30_000;

/** Ячейка Ticketpro: число, либо «—» (ID не задан), либо «н/д» (нет данных, с причиной в подсказке). */
function TicketproCell({ tp, pick }: { tp: TicketproSlotStats; pick: (t: Extract<TicketproSlotStats, { status: "ok" }>) => number }) {
  if (tp.status === "ok") return <>{pick(tp)}</>;
  if (tp.status === "unmapped") {
    return <span className="admin-muted-text" title="Не задан ID мероприятия Ticketpro в карточке сеанса">—</span>;
  }
  const reason = tp.reason === "not_configured" ? "Ticketpro не настроен" : "Ticketpro не ответил, данные не получены";
  return (
    <span className="admin-muted-text" title={reason}>
      н/д
    </span>
  );
}

/** Ячейка вкладки Google-таблицы (безнал или группы): число или «н/д». */
function SheetCell({ sheet }: { sheet: SheetSlotStats }) {
  if (sheet.status === "ok") return <>{sheet.count}</>;
  return (
    <span className="admin-muted-text" title="Google-таблица недоступна, данные не получены">
      н/д
    </span>
  );
}

type FillLevel = "ok" | "warn" | "danger" | "full";

function fillLevel(taken: number, capacity: number | null): FillLevel | null {
  if (capacity == null || capacity <= 0) return null;
  if (taken >= capacity) return "full";
  const pct = (taken / capacity) * 100;
  if (pct >= 95) return "danger";
  if (pct >= 70) return "warn";
  return "ok";
}

function fillPercent(taken: number, capacity: number | null): number {
  if (capacity == null || capacity <= 0) return 0;
  return Math.min(100, Math.round((taken / capacity) * 100));
}

function dayLabel(key: string): string {
  return new Date(`${key}T12:00:00`).toLocaleDateString("ru-RU", {
    day: "numeric",
    month: "short",
    weekday: "short",
  });
}

function formatTime(d: Date): string {
  return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function FillBar({ taken, capacity }: { taken: number; capacity: number | null }) {
  const level = fillLevel(taken, capacity);
  const pct = fillPercent(taken, capacity);
  if (capacity == null) return <span className="admin-muted-text">без лимита</span>;
  return (
    <div className="occ-fill">
      <div className="occ-bar" role="img" aria-label={`Заполнено ${pct}%`}>
        <div className={`occ-bar__fill${level && level !== "ok" ? ` occ-bar__fill--${level}` : ""}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="occ-pct">{pct}%</span>
    </div>
  );
}

function TotalsBlock({ totals }: { totals: OccupancyTotals }) {
  const level = fillLevel(totals.taken, totals.capacity);
  return (
    <div className="occ-totals">
      <div className="admin-stats-kpi__card admin-stats-kpi__card--primary">
        <div className="admin-stats-kpi__value">
          {totals.taken}
          <span className="occ-kpi-of"> / {totals.capacity ?? "∞"}</span>
        </div>
        <div className="admin-stats-kpi__label">Занято за день</div>
        <div className="occ-bar occ-bar--wide" role="img" aria-label="Заполнение за день">
          <div
            className={`occ-bar__fill${level && level !== "ok" ? ` occ-bar__fill--${level}` : ""}`}
            style={{ width: `${fillPercent(totals.taken, totals.capacity)}%` }}
          />
        </div>
      </div>
      <div className="admin-stats-kpi__card">
        <div className="admin-stats-kpi__value occ-kpi-small">{totals.free ?? "∞"}</div>
        <div className="admin-stats-kpi__label">Осталось мест</div>
      </div>
      <div className="admin-stats-kpi__card">
        <div className="admin-stats-kpi__value occ-kpi-small">{totals.printRegistered}</div>
        <div className="admin-stats-kpi__label">QR-билеты</div>
      </div>
      <div className="admin-stats-kpi__card">
        <div className="admin-stats-kpi__value occ-kpi-small">{totals.sold}</div>
        <div className="admin-stats-kpi__label">Билеты наши</div>
      </div>
      <div className="admin-stats-kpi__card">
        <div className="admin-stats-kpi__value occ-kpi-small">{totals.ticketproSold}</div>
        <div className="admin-stats-kpi__label">Ticketpro продано</div>
      </div>
      <div className="admin-stats-kpi__card">
        <div className="admin-stats-kpi__value occ-kpi-small">
          {totals.cashSheetUnavailable ? "н/д" : totals.cashSheetSold}
        </div>
        <div className="admin-stats-kpi__label">Безнал</div>
      </div>
      <div className="admin-stats-kpi__card">
        <div className="admin-stats-kpi__value occ-kpi-small">
          {totals.cashSheetUnavailable ? "н/д" : totals.groupsSheetSold}
        </div>
        <div className="admin-stats-kpi__label">Группы</div>
      </div>
      <div className="admin-stats-kpi__card">
        <div className="admin-stats-kpi__value occ-kpi-small">
          {totals.cashDeskSheetUnavailable ? "н/д" : totals.cashDeskSheetSold}
        </div>
        <div className="admin-stats-kpi__label">Касса</div>
      </div>
      <div className="admin-stats-kpi__card occ-card--muted">
        <div className="admin-stats-kpi__value occ-kpi-small">{totals.unpaid}</div>
        <div className="admin-stats-kpi__label">Не оплачено (не в занятости)</div>
      </div>
    </div>
  );
}

function SlotRowView({ slot }: { slot: OccupancySlot }) {
  const level = fillLevel(slot.taken, slot.capacity);
  return (
    <tr className={level === "full" ? "occ-row--full" : undefined}>
      <td data-label="Время" className="occ-table-num">
        <strong>{slot.timeKey}</strong>
      </td>
      <td data-label="Заполнение">
        <FillBar taken={slot.taken} capacity={slot.capacity} />
      </td>
      <td data-label="Занято" className="occ-table-num">
        {slot.taken}
        <span className="occ-of"> / {slot.capacity ?? "∞"}</span>
      </td>
      <td data-label="Остаток" className="occ-table-num">
        {level === "full" ? <span className="occ-badge">Распродано</span> : (slot.free ?? "∞")}
      </td>
      <td data-label="QR-билеты" className="occ-table-num">
        {slot.printRegistered}
      </td>
      <td data-label="Билеты наши" className="occ-table-num">
        {slot.sold}
      </td>
      <td data-label="Ticketpro: продано" className="occ-table-num">
        <TicketproCell tp={slot.ticketpro} pick={(t) => t.sold} />
      </td>
      <td data-label="Безнал" className="occ-table-num">
        <SheetCell sheet={slot.cashSheet} />
      </td>
      <td data-label="Группы" className="occ-table-num">
        <SheetCell sheet={slot.groupsSheet} />
      </td>
      <td data-label="Касса" className="occ-table-num">
        <SheetCell sheet={slot.cashDeskSheet} />
      </td>
      <td data-label="Не оплачено" className="occ-table-num occ-cell--muted" title="В занятость не входит">
        {slot.unpaid}
      </td>
    </tr>
  );
}

export default function OccupancyPage() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [data, setData] = useState<OccupancyResponse | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback(async (date: string | null) => {
    setLoading(true);
    setErrMsg("");
    try {
      const url = date
        ? `/api/admin/stats/occupancy?date=${encodeURIComponent(date)}`
        : "/api/admin/stats/occupancy";
      const r = await fetch(url, { credentials: "include", headers: { Accept: "application/json" } });
      const json = (await r.json()) as OccupancyResponse & { message?: string };
      if (!r.ok) {
        if (r.status === 401) setAuthed(false);
        throw new Error(json.message ?? "Не удалось загрузить данные");
      }
      setData(json);
      setSelectedDate(json.date);
      setUpdatedAt(new Date());
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  const [matchBusy, setMatchBusy] = useState(false);
  const [matchMsg, setMatchMsg] = useState("");

  /** Подбор ID Ticketpro по дате и времени. dryRun=true только проверяет, false записывает. */
  const runMatch = useCallback(
    async (dryRun: boolean) => {
      setMatchBusy(true);
      setMatchMsg("");
      try {
        const r = await fetch("/api/admin/ticketpro/match-slots", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ dryRun }),
        });
        const j = (await r.json()) as {
          message?: string;
          totalSlots?: number;
          ticketproEvents?: number;
          alreadySet?: number;
          matched?: number;
          written?: number;
          problems?: Array<{ reason: string }>;
        };
        if (!r.ok) throw new Error(j.message ?? "Не удалось подобрать сеансы");
        const count = (reason: string) => (j.problems ?? []).filter((p) => p.reason === reason).length;
        const head = dryRun
          ? `Проверка: совпадений ${j.matched}, записалось бы ${j.matched}`
          : `Записано ${j.written} ID`;
        setMatchMsg(
          `${head}. Уже заданы: ${j.alreadySet}. Без совпадения: ${count("no_event")}, неоднозначно: ${count("ambiguous")}, занято другим сеансом: ${count("taken")}. Сеансов: ${j.totalSlots}, мероприятий Ticketpro: ${j.ticketproEvents}.`,
        );
        if (!dryRun) await load(selectedDate);
      } catch (e) {
        setMatchMsg(e instanceof Error ? e.message : String(e));
      } finally {
        setMatchBusy(false);
      }
    },
    [load, selectedDate],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch("/api/admin/session", { credentials: "include" });
        if (cancelled) return;
        setAuthed(r.ok);
        if (r.ok) await load(null);
      } catch {
        if (!cancelled) setAuthed(false);
      } finally {
        if (!cancelled) setAuthChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  useEffect(() => {
    if (!authed || !selectedDate) return;
    const id = window.setInterval(() => void load(selectedDate), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [authed, selectedDate, load]);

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
          <h1 className="admin-login-title">Нужен вход</h1>
          <p className="admin-login-sub">Страница доступна после входа в админку.</p>
          <div style={{ marginTop: "1rem" }}>
            <a className="btn" href="/admin">
              Открыть админку
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-inner">
      <header className="admin-app-header">
        <div className="admin-brand">
          <span className="admin-brand-mark">DEI</span>
          <h1 className="admin-brand-title">Загрузка сеансов · Дом Рождества</h1>
        </div>
        <div className="admin-header-right">
          <a className="btn btn-secondary" href="/admin">
            ← Общая админка
          </a>
        </div>
      </header>

      {errMsg ? <div className="admin-alert admin-alert--err">{errMsg}</div> : null}
      {matchMsg ? <div className="admin-alert">{matchMsg}</div> : null}

      <section className="admin-panel admin-panel--tight" aria-label="Загрузка сеансов">
        <div className="admin-panel-head admin-panel-head--stack admin-panel-head--tight">
          <div className="admin-toolbar-row">
            <button
              type="button"
              className={`btn btn-secondary ${loading ? "is-loading" : ""}`}
              onClick={() => void load(selectedDate)}
              disabled={loading}
            >
              Обновить
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void runMatch(true)}
              disabled={matchBusy}
            >
              Проверить ID Ticketpro
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void runMatch(false)}
              disabled={matchBusy}
            >
              Подобрать ID Ticketpro
            </button>
            <span className="admin-hint">
              {data ? `${data.timezone} · ` : ""}
              {updatedAt ? `обновлено ${formatTime(updatedAt)} · авто каждые 30 с` : "загрузка…"}
            </span>
          </div>

          {data && data.days.length > 0 ? (
            <div className="admin-date-chips admin-date-chips--flush" role="group" aria-label="Дата">
              {data.days.map((d) => (
                <button
                  key={d}
                  type="button"
                  className={`admin-chip ${d === selectedDate ? "admin-chip--on" : ""}`}
                  onClick={() => void load(d)}
                >
                  {dayLabel(d)}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {!data ? (
          <div className="admin-empty">
            <span className="admin-spinner" aria-hidden />
          </div>
        ) : data.days.length === 0 ? (
          <div className="admin-empty admin-empty--compact">Сеансов Дома Рождества пока нет.</div>
        ) : (
          <>
            <TotalsBlock totals={data.totals} />

            {data.slots.length === 0 ? (
              <div className="admin-empty admin-empty--compact">На этот день сеансов нет.</div>
            ) : (
              <div className="admin-table-wrap occ-table-wrap">
                <table className="occ-table">
                  <thead>
                    <tr>
                      <th>Время</th>
                      <th>Заполнение</th>
                      <th>Занято</th>
                      <th>Остаток</th>
                      <th>QR-билеты</th>
                      <th>Билеты наши</th>
                      <th>Ticketpro: продано</th>
                      <th>Безнал</th>
                      <th>Группы</th>
                      <th>Касса</th>
                      <th>Не оплачено</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.slots.map((s) => (
                      <SlotRowView key={s.slotId} slot={s} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {data.totals.ticketproIncomplete ? (
              <div className="admin-alert admin-alert--err">
                Ticketpro по части сеансов не получен (н/д или не задан ID). Итог «занято» неполный.
              </div>
            ) : null}

            {data.totals.cashSheetUnavailable ? (
              <div className="admin-alert admin-alert--err">
                Google-таблица (безнал/группы) недоступна. Итог «занято» неполный.
              </div>
            ) : null}

            {data.totals.cashDeskSheetUnavailable ? (
              <div className="admin-alert admin-alert--err">
                Google-таблица продаж кассы недоступна. Итог «занято» неполный.
              </div>
            ) : null}

            <p className="admin-hint admin-hint--tight">
              Занято = QR-билеты + билеты наши + Ticketpro + безнал + группы + касса (из Google-таблиц), только
              оплаченные и без возвратов. Неоплаченные в занятость не входят. Данные обновляются по кнопке «Обновить» и
              автоматически раз в 30 с.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
