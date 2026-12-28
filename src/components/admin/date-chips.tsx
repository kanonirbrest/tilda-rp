"use client";

import { Fragment, useEffect, useRef } from "react";
import {
  formatDateChipDay,
  formatDateChipWeekday,
  formatMonthGroupLabel,
  neighborSessionDate,
  todayDateKey,
} from "@/components/admin/date-utils";

export function AdminDateChips({
  dates,
  selectedDate,
  onSelectDate,
}: {
  dates: string[];
  selectedDate: string;
  onSelectDate: (dateKey: string) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const today = todayDateKey();
  const prevDate = neighborSessionDate(dates, selectedDate, -1);
  const nextDate = neighborSessionDate(dates, selectedDate, 1);
  const captionDate = dates.includes(selectedDate) ? selectedDate : dates[0]!;
  const monthCaption = formatMonthGroupLabel(captionDate);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const frame = window.requestAnimationFrame(() => {
      const selected = scroller.querySelector<HTMLElement>("[aria-pressed='true']");
      if (!selected) return;
      const scrollerBox = scroller.getBoundingClientRect();
      const cellBox = selected.getBoundingClientRect();
      const left =
        scroller.scrollLeft +
        (cellBox.left - scrollerBox.left) -
        scroller.clientWidth / 2 +
        cellBox.width / 2;
      scroller.scrollTo({ left: Math.max(0, left), behavior: "auto" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [selectedDate, dates]);

  if (dates.length === 0) return null;

  return (
    <div className="admin-date-rail">
      {dates.length > 1 ? (
        <button
          type="button"
          className="admin-date-rail__nav"
          disabled={!prevDate}
          aria-label="Предыдущий день с сеансами"
          onClick={() => prevDate && onSelectDate(prevDate)}
        >
          ‹
        </button>
      ) : null}
      <div className="admin-date-rail__track">
        <p className="admin-date-rail__caption">{monthCaption}</p>
        <div
          ref={scrollerRef}
          className="admin-date-rail__scroller"
          role="group"
          aria-label="Даты с сеансами"
        >
          {dates.map((d, index) => {
            const selected = d === selectedDate;
            const isToday = d === today;
            const monthStart = index === 0 || dates[index - 1]!.slice(0, 7) !== d.slice(0, 7);
            return (
              <Fragment key={d}>
                {monthStart && index > 0 ? (
                  <span className="admin-date-rail__tick">{formatMonthGroupLabel(d)}</span>
                ) : null}
                <button
                  type="button"
                  className={`admin-date-cell${selected ? " admin-date-cell--on" : ""}${isToday ? " admin-date-cell--today" : ""}`}
                  aria-pressed={selected}
                  aria-current={isToday ? "date" : undefined}
                  aria-label={d}
                  onClick={() => onSelectDate(d)}
                >
                  <span className="admin-date-cell__wd">{formatDateChipWeekday(d)}</span>
                  <span className="admin-date-cell__num">{formatDateChipDay(d)}</span>
                </button>
              </Fragment>
            );
          })}
        </div>
      </div>
      {dates.length > 1 ? (
        <button
          type="button"
          className="admin-date-rail__nav"
          disabled={!nextDate}
          aria-label="Следующий день с сеансами"
          onClick={() => nextDate && onSelectDate(nextDate)}
        >
          ›
        </button>
      ) : null}
    </div>
  );
}
