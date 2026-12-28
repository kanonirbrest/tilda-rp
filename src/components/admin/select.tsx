"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Search } from "lucide-react";

export type AdminSelectOption = {
  value: string;
  label: string;
  hint?: string;
};

export function AdminSelect({
  id,
  name,
  value,
  onChange,
  options,
  placeholder = "Выбрать",
  searchPlaceholder = "Поиск…",
  disabled,
  searchable,
  "aria-label": ariaLabel,
}: {
  id?: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  options: AdminSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  searchable?: boolean;
  "aria-label"?: string;
}) {
  const autoId = useId();
  const listId = id ?? autoId;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const showSearch = searchable ?? options.length > 6;
  const selected = options.find((o) => o.value === value);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(needle) ||
        o.hint?.toLowerCase().includes(needle) ||
        o.value.toLowerCase().includes(needle),
    );
  }, [options, q]);

  useEffect(() => {
    if (!open) setQ("");
  }, [open]);

  return (
    <div className="admin-select">
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            className="admin-combo"
            disabled={disabled}
            aria-label={ariaLabel ?? placeholder}
            aria-haspopup="listbox"
            aria-expanded={open}
          >
            {showSearch ? <Search size={15} strokeWidth={1.75} aria-hidden /> : null}
            <span className={`admin-combo__value${selected ? "" : " admin-combo__value--muted"}`}>
              {selected?.label ?? placeholder}
            </span>
            <ChevronDown size={15} strokeWidth={1.75} aria-hidden />
          </button>
        </Popover.Trigger>
        <Popover.Portal container={typeof document !== "undefined" ? document.querySelector<HTMLElement>(".admin-root") ?? undefined : undefined}>
          <Popover.Content
            className="admin-pop admin-pop--menu"
            align="start"
            sideOffset={6}
            onOpenAutoFocus={(e) => {
              if (!showSearch) return;
              e.preventDefault();
              searchRef.current?.focus();
            }}
          >
            {showSearch ? (
              <div className="admin-select__search">
                <Search size={14} strokeWidth={1.75} aria-hidden />
                <input
                  ref={searchRef}
                  type="text"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={searchPlaceholder}
                  aria-label={searchPlaceholder}
                  autoComplete="off"
                />
              </div>
            ) : null}
            <div className="admin-select__list" role="listbox" id={listId} aria-label={ariaLabel ?? placeholder}>
              {filtered.length === 0 ? (
                <p className="admin-select__empty">Ничего не найдено</p>
              ) : (
                filtered.map((o) => {
                  const on = o.value === value;
                  return (
                    <button
                      key={o.value}
                      type="button"
                      role="option"
                      aria-selected={on}
                      className={`admin-select__option${on ? " admin-select__option--on" : ""}`}
                      onClick={() => {
                        onChange(o.value);
                        setOpen(false);
                      }}
                    >
                      <span className="admin-select__option-text">
                        <span>{o.label}</span>
                        {o.hint ? <span className="admin-select__hint">{o.hint}</span> : null}
                      </span>
                      {on ? <Check size={14} strokeWidth={2} aria-hidden /> : null}
                    </button>
                  );
                })
              )}
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
