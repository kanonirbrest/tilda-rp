"use client";

import type { ReactNode } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown } from "lucide-react";

export type AdminActionItem =
  | { type: "item"; label: string; onSelect: () => void; disabled?: boolean; danger?: boolean }
  | { type: "link"; label: string; href: string; target?: string }
  | { type: "separator" };

export function AdminActionMenu({
  label,
  items,
  triggerClassName = "admin-combo",
  align = "end",
  disabled,
}: {
  label: ReactNode;
  items: AdminActionItem[];
  triggerClassName?: string;
  align?: "start" | "center" | "end";
  disabled?: boolean;
}) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" className={`admin-menu-trigger ${triggerClassName}`} disabled={disabled}>
          <span className="admin-combo__value">{label}</span>
          <ChevronDown size={15} strokeWidth={1.75} aria-hidden />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={typeof document !== "undefined" ? document.querySelector<HTMLElement>(".admin-root") ?? undefined : undefined}>
        <DropdownMenu.Content className="admin-pop admin-pop--menu" align={align} sideOffset={6}>
          {items.map((item, index) => {
            if (item.type === "separator") {
              return <DropdownMenu.Separator key={`sep-${index}`} className="admin-menu-sep" />;
            }
            if (item.type === "link") {
              return (
                <DropdownMenu.Item key={item.href} asChild>
                  <a
                    href={item.href}
                    className="admin-menu-item"
                    target={item.target ?? "_blank"}
                    rel="noopener noreferrer"
                  >
                    {item.label}
                  </a>
                </DropdownMenu.Item>
              );
            }
            return (
              <DropdownMenu.Item
                key={`${item.label}-${index}`}
                className={`admin-menu-item${item.danger ? " admin-menu-item--danger" : ""}`}
                disabled={item.disabled}
                onSelect={() => item.onSelect()}
              >
                {item.label}
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
