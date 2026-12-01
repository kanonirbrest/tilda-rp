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

function padSerial(n: number): string {
  return String(n).padStart(5, "0");
}

function issuedInfo(opts: {
  count: number;
  from: number;
  to: number;
  tier: PrintTicketTier;
  test?: boolean;
  archiveDownloaded?: boolean;
}): string {
  const prefix = opts.tier === "CHILD" ? "DB" : "VB";
  const typeLabel = opts.tier === "CHILD" ? "детских" : "взрослых";
  const fromLabel = padSerial(opts.from);
  const toLabel = padSerial(opts.to);
  const base = `Создано ${opts.count} ${typeLabel}. Номера ${fromLabel}–${toLabel} (${prefix}${fromLabel}–${prefix}${toLabel}).`;
  if (opts.test) {
    return `Тестовый файл на ${opts.count} ${typeLabel}, номера ${fromLabel}–${toLabel}. В базу не записан, номера не заняты.`;
  }
  return opts.archiveDownloaded ? `${base} Архив скачан.` : base;
}

function saveBlob(blob: Blob, filename: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(a.href);
}

function filenameFromDisposition(header: string | null, fallback: string): string {
  const m = /filename="([^"]+)"/.exec(header ?? "");
  return m?.[1] ?? fallback;
}

export function PrintTicketsAdmin() {
  const [q, setQ] = useState("");
  const [count, setCount] = useState(50);
  const [tier, setTier] = useState<PrintTicketTier>("ADULT");
  const [testExport, setTestExport] = useState(false);
  const [rows, setRows] = useState<PrintRow[]>([]);
  const [total, setTotal] = useState(0);
  const [pools, setPools] = useState<PrintPool[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [rangeArchiveBusy, setRangeArchiveBusy] = useState(false);
  const [lastRange, setLastRange] = useState<{ from: number; to: number } | null>(null);

  const busy = loading || archiveBusy || rangeArchiveBusy;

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
      if (testExport) {
        const r = await fetch("/api/admin/print-tickets/pdf", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ count, tier, test: true }),
        });
        if (!r.ok) {
          const j = (await r.json().catch(() => ({}))) as { message?: string };
          throw new Error(j.message || "Не удалось собрать тестовый PDF");
        }
        const from = Number.parseInt(r.headers.get("X-Print-From-Serial") ?? "", 10);
        const to = Number.parseInt(r.headers.get("X-Print-To-Serial") ?? "", 10);
        const blob = await r.blob();
        saveBlob(
          blob,
          filenameFromDisposition(
            r.headers.get("Content-Disposition"),
            `print-tickets-test-${padSerial(from)}-${padSerial(to)}.pdf`,
          ),
        );
        setInfo(
          issuedInfo({
            count: from && to ? to - from + 1 : count,
            from,
            to,
            tier,
            test: true,
          }),
        );
        return;
      }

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
      setLastRange({ from, to });
      setInfo(
        issuedInfo({
          count: j.tickets?.length ?? count,
          from,
          to,
          tier: j.tier ?? tier,
        }),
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

  /** Повторная выгрузка уже созданного диапазона, без новой генерации. */
  async function downloadRangeArchive(from: number, to: number) {
    setErr("");
    setInfo("");
    setRangeArchiveBusy(true);
    try {
      const r = await fetch(`/api/admin/print-tickets/archive?from=${from}&to=${to}`, {
        credentials: "include",
      });
      if (r.status === 404) {
        setInfo("В этом диапазоне билетов не найдено.");
        return;
      }
      if (!r.ok) {
        const j = (await r.json().catch(() => ({}))) as { message?: string };
        throw new Error(j.message || "Не удалось собрать архив");
      }
      const blob = await r.blob();
      saveBlob(
        blob,
        filenameFromDisposition(r.headers.get("Content-Disposition"), `print-tickets_${from}-${to}.zip`),
      );
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setRangeArchiveBusy(false);
    }
  }

  /** Создаёт новую пачку (как «Сгенерировать») и сразу скачивает ZIP с Excel + PNG QR. */
  async function onIssueArchive() {
    setErr("");
    setInfo("");
    setArchiveBusy(true);
    try {
      const r = await fetch("/api/admin/print-tickets/archive", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count, tier, test: testExport }),
      });
      const fromHeader = Number.parseInt(r.headers.get("X-Print-From-Serial") ?? "", 10);
      const toHeader = Number.parseInt(r.headers.get("X-Print-To-Serial") ?? "", 10);
      const issuedTier: PrintTicketTier =
        r.headers.get("X-Print-Tier") === "CHILD" ? "CHILD"
        : r.headers.get("X-Print-Tier") === "ADULT" ? "ADULT"
        : tier;

      if (!r.ok) {
        const j = (await r.json().catch(() => ({}))) as {
          message?: string;
          fromSerial?: number;
          toSerial?: number;
          tier?: PrintTicketTier;
        };
        if (j.fromSerial != null && j.toSerial != null) {
          setLastRange({ from: j.fromSerial, to: j.toSerial });
          await load(q);
        }
        throw new Error(j.message || "Не удалось создать архив");
      }

      const from = Number.isFinite(fromHeader) ? fromHeader : 0;
      const to = Number.isFinite(toHeader) ? toHeader : 0;
      const testFile = r.headers.get("X-Print-Test") === "1";
      const blob = await r.blob();
      saveBlob(
        blob,
        filenameFromDisposition(
          r.headers.get("Content-Disposition"),
          testFile ?
            `print-tickets-test_${padSerial(from)}-${padSerial(to)}.zip`
          : `print-tickets_${padSerial(from)}-${padSerial(to)}.zip`,
        ),
      );
      if (!testFile && from && to) setLastRange({ from, to });
      setInfo(
        issuedInfo({
          count: from && to ? to - from + 1 : count,
          from,
          to,
          tier: issuedTier,
          test: testFile,
          archiveDownloaded: true,
        }),
      );
      if (!testFile) await load(q);
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setArchiveBusy(false);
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
          <label className="admin-check">
            <input
              type="checkbox"
              checked={testExport}
              onChange={(e) => setTestExport(e.target.checked)}
            />
            Тестовая выгрузка
          </label>
          <button type="submit" className="btn" disabled={busy}>
            Сгенерировать билеты
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={() => void onIssueArchive()}
          >
            {archiveBusy ? "Собираем архив…" : "Сгенерировать архив"}
          </button>
          {lastRange ? (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => downloadPdf(lastRange.from, lastRange.to)}
              >
                Скачать PDF {padSerial(lastRange.from)}–{padSerial(lastRange.to)}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => void downloadRangeArchive(lastRange.from, lastRange.to)}
              >
                {rangeArchiveBusy ?
                  "Собираем архив…"
                : `Скачать архив ${padSerial(lastRange.from)}–${padSerial(lastRange.to)}`}
              </button>
            </>
          ) : null}
        </form>
        <p className="admin-hint admin-hint--inline">
          Сгенерировать билеты — PDF. Сгенерировать архив — Excel + PNG с QR. Оба создают новые билеты. Галочка
          «Тестовая выгрузка» только скачивает файл: билеты в базу не пишутся и номера не занимаются. QR из такого
          файла не откроет билет. Взрослые VB00001–VB05000, детские DB05001–DB10000. Повторное скачивание архива
          той же пачки билеты не создаёт.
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
