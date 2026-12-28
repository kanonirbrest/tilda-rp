"use client";

import { useCallback, useEffect, useState } from "react";
import { OccupancyBoard } from "@/components/occupancy-board";
import type { OccupancyResponse } from "@/lib/admin-occupancy";
import { CASHIER_HOME } from "@/lib/staff-home";

const REFRESH_MS = 30_000;

export function KassaOccupancy() {
  const [data, setData] = useState<OccupancyResponse | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

  const load = useCallback(async (date: string | null, opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) {
      setLoading(true);
      setErrMsg("");
    }
    try {
      const url = date
        ? `/api/kassa/occupancy?date=${encodeURIComponent(date)}`
        : "/api/kassa/occupancy";
      const r = await fetch(url, { credentials: "include", headers: { Accept: "application/json" } });
      const json = (await r.json()) as OccupancyResponse & { message?: string };
      if (!r.ok) {
        if (r.status === 401) {
          window.location.href = CASHIER_HOME;
          return;
        }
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

  useEffect(() => {
    void load(null);
  }, [load]);

  useEffect(() => {
    if (!selectedDate) return;
    const id = window.setInterval(() => void load(selectedDate, { silent: true }), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [selectedDate, load]);

  async function logout() {
    await fetch("/api/staff/logout", { method: "POST" });
    window.location.href = CASHIER_HOME;
  }

  return (
    <div className="admin-inner">
      <header className="admin-app-header">
        <div className="admin-brand">
          <span className="admin-brand-mark">DEI</span>
          <h1 className="admin-brand-title">Загрузка сеансов · Дом Рождества</h1>
        </div>
        <div className="admin-header-right">
          <button type="button" className="btn-ghost" onClick={() => void logout()}>
            Выйти
          </button>
        </div>
      </header>

      <OccupancyBoard
        data={data}
        selectedDate={selectedDate}
        loading={loading}
        updatedAt={updatedAt}
        errMsg={errMsg}
        onRefresh={() => void load(selectedDate)}
        onSelectDate={(d) => {
          if (d === selectedDate) return;
          setSelectedDate(d);
          void load(d);
        }}
      />
    </div>
  );
}
