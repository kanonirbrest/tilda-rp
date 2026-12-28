"use client";

import { useEffect, useId, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Calendar, ChevronDown } from "lucide-react";
import { DayPicker, type DateRange } from "react-day-picker";
import { ru } from "react-day-picker/locale";
import {
  formatDateKeyNumeric,
  formatDateRangeLabel,
  formatMonthCaption,
  parseYmd,
  toYmd,
  todayDateKey,
} from "@/components/admin/date-utils";

function sessionDatesToModifiers(sessionDates?: string[]) {
  if (!sessionDates?.length) return undefined;
  const days = sessionDates.map(parseYmd).filter((d): d is Date => d != null);
  return days.length > 0 ? { session: days } : undefined;
}

const calFormatters = {
  formatCaption: (month: Date) => formatMonthCaption(month),
};

type DateFieldProps = {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (ymd: string) => void;
  disabled?: boolean;
  required?: boolean;
  placeholder?: string;
  sessionDates?: string[];
  todayAction?: boolean;
  /** Квадратный календарь сразу, без выпадашки. */
  inline?: boolean;
  compact?: boolean;
  "aria-label"?: string;
};

export function AdminDateField({
  id,
  name,
  value,
  defaultValue = "",
  onChange,
  disabled,
  required,
  placeholder = "Дата",
  sessionDates,
  todayAction,
  inline,
  compact,
  "aria-label": ariaLabel,
}: DateFieldProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const controlled = value !== undefined;
  const [internal, setInternal] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const current = controlled ? value : internal;
  const selected = current ? parseYmd(current) : undefined;
  const modifiers = sessionDatesToModifiers(sessionDates);
  const [month, setMonth] = useState<Date>(selected ?? new Date());

  useEffect(() => {
    const next = current ? parseYmd(current) : undefined;
    if (next) setMonth(next);
  }, [current]);

  function setYmd(next: string) {
    if (next === current) return;
    if (!controlled) setInternal(next);
    onChange?.(next);
  }

  const picker = (
    <DayPicker
      mode="single"
      locale={ru}
      weekStartsOn={1}
      selected={selected}
      month={month}
      onMonthChange={setMonth}
      onSelect={(day) => {
        if (!day) return;
        setYmd(toYmd(day));
        if (!inline) setOpen(false);
      }}
      modifiers={modifiers}
      modifiersClassNames={modifiers ? { session: "admin-cal-day--session" } : undefined}
      formatters={
        compact || !inline ?
          {
            formatCaption: (month: Date) =>
              month.toLocaleDateString("ru-RU", { month: "short", year: "numeric" }).replace(/\s*г\.?$/, ""),
          }
        : calFormatters
      }
    />
  );

  const todayBtn = todayAction ? (
    <button
      type="button"
      className="admin-pop__footer-btn"
      disabled={disabled}
      onClick={() => {
        setYmd(todayDateKey());
        if (!inline) setOpen(false);
      }}
    >
      Сегодня
    </button>
  ) : null;

  return (
    <div className={`admin-date-field${inline ? " admin-date-field--inline" : ""}`}>
      {name ? <input type="hidden" id={fieldId} name={name} value={current} required={required} /> : null}
      {inline ? (
        <div
          className={`admin-date-cal admin-date-cal--rdp${compact ? " admin-date-cal--compact" : ""}`}
          role="group"
          aria-label={ariaLabel ?? placeholder}
        >
          {picker}
          {todayBtn}
        </div>
      ) : (
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>
            <button
              type="button"
              className="admin-date-input"
              disabled={disabled}
              aria-label={ariaLabel ?? placeholder}
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-controls={name ? undefined : fieldId}
            >
              <Calendar size={15} strokeWidth={1.75} aria-hidden />
              <span>{current ? formatDateKeyNumeric(current) : placeholder}</span>
            </button>
          </Popover.Trigger>
          <Popover.Portal
            container={
              typeof document !== "undefined" ?
                (document.querySelector<HTMLElement>(".admin-root") ?? undefined)
              : undefined
            }
          >
            <Popover.Content className="admin-pop admin-pop--cal" align="start" sideOffset={6}>
              <div className="admin-date-cal admin-date-cal--rdp admin-date-cal--compact">
                {picker}
                {todayBtn}
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}

type DateRangeFieldProps = {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  disabled?: boolean;
  "aria-label"?: string;
};

export function AdminDateRangeField({
  from,
  to,
  onChange,
  disabled,
  "aria-label": ariaLabel,
}: DateRangeFieldProps) {
  const [open, setOpen] = useState(false);
  const fromDate = parseYmd(from);
  const toDate = parseYmd(to);
  const selected: DateRange | undefined =
    fromDate ? { from: fromDate, to: toDate ?? fromDate } : undefined;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="admin-combo admin-combo--wide"
          disabled={disabled}
          aria-label={ariaLabel ?? "Диапазон дат"}
        >
          <Calendar size={15} strokeWidth={1.75} aria-hidden />
          <span className="admin-combo__value">
            {from && to ? formatDateRangeLabel(from, to) : "Выберите период"}
          </span>
          <ChevronDown size={15} strokeWidth={1.75} aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal
        container={
          typeof document !== "undefined" ?
            (document.querySelector<HTMLElement>(".admin-root") ?? undefined)
          : undefined
        }
      >
        <Popover.Content className="admin-pop admin-pop--cal" align="start" sideOffset={6}>
          <DayPicker
            mode="range"
            locale={ru}
            weekStartsOn={1}
            selected={selected}
            defaultMonth={fromDate ?? toDate}
            onSelect={(range) => {
              if (!range?.from) return;
              const nextFrom = toYmd(range.from);
              const nextTo = range.to ? toYmd(range.to) : nextFrom;
              onChange(nextFrom, nextTo);
              if (range.to) setOpen(false);
            }}
            formatters={calFormatters}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
