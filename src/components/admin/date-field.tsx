"use client";

import { useId, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Calendar, ChevronDown } from "lucide-react";
import { DayPicker, type DateRange } from "react-day-picker";
import { ru } from "react-day-picker/locale";
import {
  formatDateKeyShort,
  formatDateRangeLabel,
  parseYmd,
  toYmd,
  todayDateKey,
} from "@/components/admin/date-utils";

function sessionDatesToModifiers(sessionDates?: string[]) {
  if (!sessionDates?.length) return undefined;
  const days = sessionDates.map(parseYmd).filter((d): d is Date => d != null);
  return days.length > 0 ? { session: days } : undefined;
}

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

  function setYmd(next: string) {
    if (!controlled) setInternal(next);
    onChange?.(next);
  }

  return (
    <div className="admin-date-field">
      {name ? <input type="hidden" id={fieldId} name={name} value={current} required={required} /> : null}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="admin-combo"
            disabled={disabled}
            aria-label={ariaLabel ?? placeholder}
            aria-controls={name ? undefined : fieldId}
          >
            <Calendar size={15} strokeWidth={1.75} aria-hidden />
            <span className="admin-combo__value">{current ? formatDateKeyShort(current) : placeholder}</span>
            <ChevronDown size={15} strokeWidth={1.75} aria-hidden />
          </button>
        </Popover.Trigger>
        <Popover.Portal container={typeof document !== "undefined" ? document.querySelector<HTMLElement>(".admin-root") ?? undefined : undefined}>
          <Popover.Content className="admin-pop admin-pop--cal" align="start" sideOffset={6}>
            <DayPicker
              mode="single"
              locale={ru}
              weekStartsOn={1}
              selected={selected}
              defaultMonth={selected}
              onSelect={(day) => {
                if (!day) return;
                setYmd(toYmd(day));
                setOpen(false);
              }}
              modifiers={modifiers}
              modifiersClassNames={modifiers ? { session: "admin-cal-day--session" } : undefined}
            />
            {todayAction ? (
              <button
                type="button"
                className="admin-pop__footer-btn"
                onClick={() => {
                  setYmd(todayDateKey());
                  setOpen(false);
                }}
              >
                Сегодня
              </button>
            ) : null}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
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
      <Popover.Portal container={typeof document !== "undefined" ? document.querySelector<HTMLElement>(".admin-root") ?? undefined : undefined}>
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
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
