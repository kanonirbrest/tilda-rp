"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { AdminActionMenu } from "@/components/admin/action-menu";
import { AdminLoadingOverlay } from "@/components/admin/loading-overlay";
import { AdminModalFrame } from "@/components/admin/modal";
import { AdminPagination } from "@/components/admin/pagination";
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
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(50);
  const [tier, setTier] = useState<PrintTicketTier>("ADULT");
  const [testExport, setTestExport] = useState(false);
  const [rows, setRows] = useState<PrintRow[]>([]);
  const [total, setTotal] = useState(0);
  const [pools, setPools] = useState<PrintPool[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [format, setFormat] = useState<"archive" | "pdf">("archive");
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [rangeArchiveBusy, setRangeArchiveBusy] = useState(false);
  const [lastRange, setLastRange] = useState<{ from: number; to: number } | null>(null);

  const busy = loading || archiveBusy || rangeArchiveBusy;
  const pool = pools.find((p) => p.tier === tier);

  function openCreate() {
    setErr("");
    setInfo("");
    setTestExport(false);
    setCreateOpen(true);
  }

  function closeCreate() {
    if (busy) return;
    setErr("");
    setCreateOpen(false);
  }

  function onCreate(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    void (format === "archive" ? onIssueArchive() : onIssuePdf());
  }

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

  async function onIssuePdf() {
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
        setCreateOpen(false);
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
      setCreateOpen(false);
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

  /** Создаёт новую пачку (из попапа «Создать архив») и сразу скачивает ZIP с Excel + PNG QR. */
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
          // Билеты уже созданы: закрываем попап, чтобы повторный клик не выпустил вторую пачку.
          setLastRange({ from: j.fromSerial, to: j.toSerial });
          setCreateOpen(false);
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
      setCreateOpen(false);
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
      <AdminLoadingOverlay
        show={loading || rangeArchiveBusy}
        label={rangeArchiveBusy ? "Собираем архив…" : "Загрузка…"}
      />
      <div className="admin-panel-head admin-panel-head--tight">
        <div className="admin-print-toolbar">
          <button type="button" className="btn btn-create btn-compact" disabled={busy} onClick={openCreate}>
            <Plus size={15} strokeWidth={2} aria-hidden />
            Создать архив
          </button>
          {lastRange ? (
            <AdminActionMenu
              triggerClassName="btn btn-secondary btn-compact"
              label={`${padSerial(lastRange.from)}–${padSerial(lastRange.to)}`}
              disabled={busy}
              items={[
                {
                  type: "item",
                  label: "Скачать PDF",
                  onSelect: () => downloadPdf(lastRange.from, lastRange.to),
                },
                {
                  type: "item",
                  label: rangeArchiveBusy ? "Собираем архив…" : "Скачать архив",
                  onSelect: () => void downloadRangeArchive(lastRange.from, lastRange.to),
                  disabled: rangeArchiveBusy,
                },
              ]}
            />
          ) : null}
        </div>
      </div>

      {err && !createOpen ? <div className="admin-alert admin-alert--err">{err}</div> : null}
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
        <>
          <div className="admin-slot-list" role="list">
            {(() => {
              const pageSize = 30;
              const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
              const safePage = Math.min(page, totalPages);
              return rows.slice((safePage - 1) * pageSize, safePage * pageSize);
            })().map((row) => (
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
          <AdminPagination page={page} pageSize={30} total={rows.length} onPageChange={setPage} />
        </>
      )}

      {createOpen ? (
        <AdminModalFrame title="Создать печатные билеты" onClose={closeCreate}>
          <form className="admin-print-form" onSubmit={onCreate}>
            <label className="admin-field">
              Количество
              <input
                type="number"
                min={1}
                max={PRINT_TICKET_ISSUE_MAX}
                value={count}
                disabled={busy}
                onChange={(e) => setCount(Number.parseInt(e.target.value, 10) || 1)}
              />
            </label>
            <label className="admin-field">
              Тип билета
              <select
                value={tier}
                disabled={busy}
                onChange={(e) => setTier(e.target.value === "CHILD" ? "CHILD" : "ADULT")}
              >
                <option value="ADULT">Взрослый (VB00001–VB05000)</option>
                <option value="CHILD">Детский (DB05001–DB10000)</option>
              </select>
            </label>
            <label className="admin-field">
              Формат
              <select
                value={format}
                disabled={busy}
                onChange={(e) => setFormat(e.target.value === "pdf" ? "pdf" : "archive")}
              >
                <option value="archive">Архив: Excel и картинки QR</option>
                <option value="pdf">PDF для печати</option>
              </select>
            </label>
            <label className="admin-check">
              <input
                type="checkbox"
                checked={testExport}
                disabled={busy}
                onChange={(e) => setTestExport(e.target.checked)}
              />
              Тестовый файл, билеты не создавать
            </label>
            <p className="admin-hint">
              {testExport ?
                "Скачается только образец. Номера останутся свободными, QR-коды работать не будут."
              : `Будет создано новых билетов: ${count}${pool ? `, начиная с ${pool.nextSeriesCode}. Свободно номеров: ${pool.remaining}` : ""}.${
                  format === "pdf" ? " PDF можно будет скачать на вкладке после создания." : ""
                }`}
            </p>
            {err ? <div className="admin-alert admin-alert--err">{err}</div> : null}
            <div className="admin-modal-actions">
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={closeCreate}>
                Отмена
              </button>
              <button type="submit" className="btn" disabled={busy}>
                {busy ? "Создаём…"
                : testExport ? "Скачать тестовый файл"
                : format === "archive" ? "Создать и скачать архив"
                : "Создать билеты"}
              </button>
            </div>
          </form>
        </AdminModalFrame>
      ) : null}
    </section>
  );
}
