"use client";

import { useEffect, useMemo, useState } from "react";
import {
  firstSessionInMonth,
  formatDateChipDay,
  formatMonthCaption,
  lastSessionInMonth,
  monthCalendarCells,
  monthKey,
  neighborSessionMonth,
  todayDateKey,
  WEEKDAY_LABELS_MON,
} from "@/components/admin/date-utils";

function monthFromDate(dateKey: string, fallbackDates: string[]): string {
  if (/^\d{4}-\d{2}/.test(dateKey)) return monthKey(dateKey);
  return fallbackDates[0] ? monthKey(fallbackDates[0]) : monthKey(todayDateKey());
}

export function AdminDateChips({
  dates,
  selectedDate,
  onSelectDate,
}: {
  dates: string[];
  selectedDate: string;
  onSelectDate: (dateKey: string) => void;
}) {
  const today = todayDateKey();
  const [viewMonth, setViewMonth] = useState(() => monthFromDate(selectedDate, dates));
  const sessionSet = useMemo(() => new Set(dates), [dates]);

  useEffect(() => {
    setViewMonth(monthFromDate(selectedDate, dates));
  }, [selectedDate, dates]);

  if (dates.length === 0) return null;

  const anchor = `${viewMonth}-01`;
  const cells = monthCalendarCells(anchor);
  const prevMonth = neighborSessionMonth(dates, viewMonth, -1);
  const nextMonth = neighborSessionMonth(dates, viewMonth, 1);
  const showNav = Boolean(prevMonth || nextMonth);

  const goMonth = (dir: -1 | 1) => {
    const month = dir === -1 ? prevMonth : nextMonth;
    if (!month) return;
    setViewMonth(month);
    const pick =
      dir === -1 ? lastSessionInMonth(dates, month) : firstSessionInMonth(dates, month);
    if (pick) onSelectDate(pick);
  };

  return (
    <div className="admin-date-cal" role="group" aria-label="Календарь дат с сеансами">
      <div className="admin-date-cal__head">
        {showNav ? (
          <button
            type="button"
            className="admin-date-cal__nav"
            disabled={!prevMonth}
            aria-label="Предыдущий месяц с сеансами"
            onClick={() => goMonth(-1)}
          >
            ‹
          </button>
        ) : (
          <span className="admin-date-cal__nav-spacer" aria-hidden />
        )}
        <p className="admin-date-cal__caption">{formatMonthCaption(anchor)}</p>
        {showNav ? (
          <button
            type="button"
            className="admin-date-cal__nav"
            disabled={!nextMonth}
            aria-label="Следующий месяц с сеансами"
            onClick={() => goMonth(1)}
          >
            ›
          </button>
        ) : (
          <span className="admin-date-cal__nav-spacer" aria-hidden />
        )}
      </div>
      <div className="admin-date-cal__week" aria-hidden="true">
        {WEEKDAY_LABELS_MON.map((wd) => (
          <span key={wd}>{wd}</span>
        ))}
      </div>
      <div className="admin-date-cal__grid">
        {cells.map((cell) => {
          const hasSession = sessionSet.has(cell.key);
          const selected = cell.key === selectedDate;
          const isToday = cell.key === today;
          const dayNum = formatDateChipDay(cell.key);
          const className = [
            "admin-date-cal__day",
            cell.inMonth ? "" : "admin-date-cal__day--out",
            hasSession ? "" : "admin-date-cal__day--empty",
            selected ? "admin-date-cal__day--on" : "",
            isToday ? "admin-date-cal__day--today" : "",
          ]
            .filter(Boolean)
            .join(" ");

          if (!hasSession) {
            return (
              <span key={cell.key} className={className} aria-hidden={!cell.inMonth}>
                {dayNum}
              </span>
            );
          }

          return (
            <button
              key={cell.key}
              type="button"
              className={className}
              aria-pressed={selected}
              aria-current={isToday ? "date" : undefined}
              aria-label={cell.key}
              onClick={() => onSelectDate(cell.key)}
            >
              {dayNum}
            </button>
          );
        })}
      </div>
    </div>
  );
}
