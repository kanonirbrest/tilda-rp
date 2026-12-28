"use client";

import { useCallback, useEffect, useState } from "react";
import { OccupancyBoard } from "@/components/occupancy-board";
import { AdminActionMenu } from "@/components/admin/action-menu";
import type { OccupancyResponse } from "@/lib/admin-occupancy";

const REFRESH_MS = 30_000;

/** embedded — внутри вкладки админки, без собственной шапки. */
export function AdminOccupancy({ embedded = false }: { embedded?: boolean }) {
  const [authChecked, setAuthChecked] = useState(false);
  const [authed, setAuthed] = useState(false);
  const [data, setData] = useState<OccupancyResponse | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [matchBusy, setMatchBusy] = useState(false);
  const [matchMsg, setMatchMsg] = useState("");

  const load = useCallback(async (date: string | null, opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) {
      setLoading(true);
      setErrMsg("");
    }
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
      if (!silent) setErrMsg(e instanceof Error ? e.message : String(e));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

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
    const id = window.setInterval(() => void load(selectedDate, { silent: true }), REFRESH_MS);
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

  const board = (
      <OccupancyBoard
        data={data}
        selectedDate={selectedDate}
        loading={loading}
        updatedAt={updatedAt}
        errMsg={errMsg}
        extraAlert={matchMsg}
        onRefresh={() => void load(selectedDate)}
        onSelectDate={(d) => {
          if (d === selectedDate) return;
          setSelectedDate(d);
          void load(d);
        }}
        toolbarExtra={
          <AdminActionMenu
            triggerClassName="btn btn-secondary btn-compact"
            label="Ticketpro"
            disabled={matchBusy}
            items={[
              { type: "item", label: "Проверить ID", onSelect: () => void runMatch(true) },
              { type: "item", label: "Подобрать ID", onSelect: () => void runMatch(false) },
            ]}
          />
        }
      />
  );

  if (embedded) return board;

  return (
    <div className="admin-inner">
      <header className="admin-app-header">
        <div className="admin-brand">
          <span className="admin-brand-mark">DEI</span>
          <h1 className="admin-brand-title">Загрузка сеансов · Дом Рождества</h1>
        </div>
        <div className="admin-header-right">
          <a className="btn-ghost" href="/kassa">
            Касса
          </a>
          <a className="btn-ghost" href="/admin">
            ← Админка
          </a>
        </div>
      </header>

      {board}
    </div>
  );
}
