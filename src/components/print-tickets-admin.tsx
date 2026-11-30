"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { PRINT_TICKET_ISSUE_MAX } from "@/lib/print-ticket-token";
type PrintTicketTier = "ADULT" | "CHILD";

type PrintRow = {
  id: string;
  serial: number;
  serialLabel: string;
  seriesCode: string;
  displayCode: string;
  tier: PrintTicketTier;
  tierLabel: string;
  status: "unregistered" | "registered" | "used" | "cancelled";
  customerName: string | null;
  email: string | null;
  phone: string | null;
  slotTitle: string | null;
  dateKey: string | null;
};

type PrintPool = {
  tier: PrintTicketTier;
  seriesPrefix: string;
  nextSerialLabel: string;
  nextSeriesCode: string;
  remaining: number;
};

function statusLabel(s: PrintRow["status"]): string {
  if (s === "registered") return "зарегистрирован";
  if (s === "used") return "прошёл";
  if (s === "cancelled") return "бронь снята";
  return "не зарегистрирован";
}

export function PrintTicketsAdmin() {
  const [q, setQ] = useState("");
  const [count, setCount] = useState(50);
  const [tier, setTier] = useState<PrintTicketTier>("ADULT");
  const [rows, setRows] = useState<PrintRow[]>([]);
  const [total, setTotal] = useState(0);
  const [pools, setPools] = useState<PrintPool[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [archiveBusy, setArchiveBusy] = useState<1 | 2 | null>(null);
  const [rangeArchiveBusy, setRangeArchiveBusy] = useState(false);
  const [lastRange, setLastRange] = useState<{ from: number; to: number } | null>(null);

  const load = useCallback(async (query: string) => {
    setLoading(true);
    setErr("");
    try {
      const r = await fetch(
        `/api/admin/print-tickets?q=${encodeURIComponent(query)}&limit=80`,
        { credentials: "include" },
      );
      const j = (await r.json()) as {
        tickets?: PrintRow[];
        total?: number;
        pools?: PrintPool[];
        message?: string;
      };
      if (!r.ok) throw new Error(j.message || "Не удалось загрузить билеты");
      setRows(j.tickets ?? []);
      setTotal(j.total ?? 0);
      setPools(j.pools ?? []);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load("");
  }, [load]);

  async function onIssue(e: FormEvent) {
    e.preventDefault();
    setErr("");
    setInfo("");
    setLoading(true);
    try {
      const r = await fetch("/api/admin/print-tickets", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count, tier }),
      });
      const j = (await r.json()) as {
        fromSerial?: number;
        toSerial?: number;
        tickets?: unknown[];
        tier?: PrintTicketTier;
        message?: string;
      };
      if (!r.ok) throw new Error(j.message || "Не удалось создать билеты");
      const from = j.fromSerial ?? 0;
      const to = j.toSerial ?? 0;
      const prefix = j.tier === "CHILD" ? "DB" : "VB";
      const typeLabel = j.tier === "CHILD" ? "детских" : "взрослых";
      const fromLabel = String(from).padStart(5, "0");
      const toLabel = String(to).padStart(5, "0");
      setLastRange({ from, to });
      setInfo(
        `Создано ${j.tickets?.length ?? count} ${typeLabel}. Номера ${fromLabel}–${toLabel} (${prefix}${fromLabel}–${prefix}${toLabel}).`,
      );
      await load(q);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  function downloadPdf(from: number, to: number) {
    window.open(`/api/admin/print-tickets/pdf?from=${from}&to=${to}`, "_blank", "noopener");
  }

  /** Пакеты собираются по одному: каждый архив — отдельный запрос, чтобы не упереться в таймаут сервера. */
  /** Возвращает false, если в диапазоне пакета ещё нет билетов (пустой пакет — не ошибка). */
  async function downloadArchive(query: string, fallbackName: string, errorText: string): Promise<boolean> {
    const r = await fetch(`/api/admin/print-tickets/archive?${query}`, {
      credentials: "include",
    });
    if (r.status === 404) return false;
    if (!r.ok) {
      const j = (await r.json().catch(() => ({}))) as { message?: string };
      throw new Error(j.message || errorText);
    }
    const blob = await r.blob();
    const m = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = m?.[1] ?? fallbackName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(a.href);
    return true;
  }

  function downloadPackageArchive(pkg: 1 | 2): Promise<boolean> {
    return downloadArchive(
      `package=${pkg}`,
      `print-tickets-package-${pkg}.zip`,
      `Не удалось собрать архив пакета #${pkg}`,
    );
  }

  /** Архив только по последней сгенерированной партии (Excel + PNG с QR). */
  async function downloadRangeArchive(from: number, to: number) {
    setErr("");
    setInfo("");
    setRangeArchiveBusy(true);
    try {
      const ok = await downloadArchive(
        `from=${from}&to=${to}`,
        `print-tickets_${from}-${to}.zip`,
        "Не удалось собрать архив",
      );
      if (!ok) setInfo("В этом диапазоне билетов не найдено.");
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setRangeArchiveBusy(false);
    }
  }

  async function downloadArchives() {
    setErr("");
    setInfo("");
    try {
      const downloaded: number[] = [];
      const empty: number[] = [];
      for (const pkg of [1, 2] as const) {
        setArchiveBusy(pkg);
        if (await downloadPackageArchive(pkg)) downloaded.push(pkg);
        else empty.push(pkg);
      }
      if (downloaded.length === 0) {
        setInfo("В диапазонах пакетов пока нет билетов — архивы не собраны.");
      } else {
        const parts = [`Скачан архив: ${downloaded.map((p) => `пакет #${p}`).join(", ")}.`];
        if (empty.length > 0) {
          parts.push(`Пустые (билетов нет): ${empty.map((p) => `#${p}`).join(", ")}.`);
        }
        setInfo(parts.join(" "));
      }
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setArchiveBusy(null);
    }
  }

  async function cancelReservation(id: string) {
    if (!confirm("Снять бронь? Гость сможет выбрать дату заново, QR не меняется.")) return;
    setErr("");
    setInfo("");
    try {
      const r = await fetch(`/api/admin/print-tickets/${encodeURIComponent(id)}/cancel`, {
        method: "POST",
        credentials: "include",
      });
      const j = (await r.json()) as { message?: string };
      if (!r.ok) throw new Error(j.message || "Не удалось снять бронь");
      setInfo("Бронь снята.");
      await load(q);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <section className="admin-panel admin-panel--tight" aria-label="Печатные билеты">
      <div className="admin-panel-head admin-panel-head--tight">
        <form className="admin-toolbar-row" onSubmit={(e) => void onIssue(e)}>
          <label className="admin-field admin-field-narrow">
            Количество
            <input
              type="number"
              min={1}
              max={PRINT_TICKET_ISSUE_MAX}
              value={count}
              onChange={(e) => setCount(Number.parseInt(e.target.value, 10) || 1)}
            />
          </label>
          <label className="admin-field">
            Тип
            <select
              value={tier}
              onChange={(e) => setTier(e.target.value === "CHILD" ? "CHILD" : "ADULT")}
            >
              <option value="ADULT">Взрослый</option>
              <option value="CHILD">Детский</option>
            </select>
          </label>
          <button type="submit" className="btn" disabled={loading}>
            Сгенерировать
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={archiveBusy !== null}
            onClick={() => void downloadArchives()}
          >
            {archiveBusy !== null ?
              `Генерируем пакет #${archiveBusy}…`
            : "Архивы пакетов целиком (#1 и #2)"}
          </button>
          {lastRange ? (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => downloadPdf(lastRange.from, lastRange.to)}
              >
                Скачать PDF {String(lastRange.from).padStart(5, "0")}–{String(lastRange.to).padStart(5, "0")}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={rangeArchiveBusy}
                onClick={() => void downloadRangeArchive(lastRange.from, lastRange.to)}
              >
                {rangeArchiveBusy ?
                  "Собираем архив…"
                : `Скачать архив ${String(lastRange.from).padStart(5, "0")}–${String(lastRange.to).padStart(5, "0")}`}
              </button>
            </>
          ) : null}
        </form>
        <p className="admin-hint admin-hint--inline">
          Взрослые VB00001–VB05000, детские DB05001–DB10000 — нумерация у каждого типа своя: 20 взрослых, следующая взрослая партия с 21. Архив: Excel (номер, серия, код QR) и папка png/ с файлами 00001.png. QR ведёт на регистрацию, этот же код — на входе.
        </p>
      </div>

      {err ? <div className="admin-alert admin-alert--err">{err}</div> : null}
      {info ? <div className="admin-alert admin-alert--ok">{info}</div> : null}

      <form
        className="admin-toolbar-row"
        onSubmit={(e) => {
          e.preventDefault();
          void load(q);
        }}
      >
        <input
          type="search"
          placeholder="Код, номер или почта"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button type="submit" className="btn btn-secondary" disabled={loading}>
          Найти
        </button>
        <span className="admin-muted-text">
          Всего: {total}
          {pools.length > 0 ?
            ` · ${pools
              .map(
                (p) =>
                  `след. ${p.tier === "CHILD" ? "детский" : "взрослый"} ${p.nextSeriesCode} (осталось ${p.remaining})`,
              )
              .join(" · ")}`
          : ""}
        </span>
      </form>

      {rows.length === 0 ? (
        <div className="admin-empty admin-empty--compact">{loading ? "Загрузка…" : "Печатных билетов нет"}</div>
      ) : (
        <div className="admin-slot-list" role="list">
          {rows.map((row) => (
            <div key={row.id} className="admin-slot-row" role="listitem">
              <div className="admin-slot-row__time mono">{row.seriesCode ?? row.serialLabel}</div>
              <div className="admin-slot-row__main">
                <span className="admin-slot-row__title mono">{row.displayCode}</span>
                <span className="admin-slot-row__meta">
                  {row.tierLabel.toLowerCase()}
                  {` · ${statusLabel(row.status)}`}
                  {row.email ? ` · ${row.email}` : ""}
                  {row.phone ? ` · ${row.phone}` : ""}
                  {row.dateKey ? ` · ${row.dateKey}` : ""}
                  {row.slotTitle ? ` · ${row.slotTitle}` : ""}
                </span>
              </div>
              {row.status === "registered" ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void cancelReservation(row.id)}
                >
                  Снять бронь
                </button>
              ) : null}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
