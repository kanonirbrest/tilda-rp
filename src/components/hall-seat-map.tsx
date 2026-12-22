"use client";

import { useMemo } from "react";
import type { ConcertSeat } from "@/lib/concert-seat";
import type { HallSector } from "@/lib/hall/events";
import { HALL_ALL_ROWS, hallRowSeatCount } from "@/lib/hall/seat-map";

type SeatMapMode = "buy" | "staff" | "sale";

type SeatState = "unavailable" | "bought" | "complimentary" | "held" | "selected" | "free";

type HallSeatMapProps = {
  seats: ConcertSeat[];
  occupied: Set<string>;
  complimentary?: Set<string>;
  selected: Set<string>;
  onToggle: (key: string) => void;
  disabled?: boolean;
  mode?: SeatMapMode;
};

const EMPTY_SET = new Set<string>();

function seatState(
  seat: ConcertSeat,
  occupied: Set<string>,
  complimentary: Set<string>,
  selected: Set<string>,
  mode: SeatMapMode,
): SeatState {
  const blocked =
    occupied.has(seat.key) ||
    complimentary.has(seat.key) ||
    seat.availability !== "sale" ||
    !seat.selectable;

  if (mode === "buy") {
    if (blocked) return "unavailable";
    if (selected.has(seat.key)) return "selected";
    return "free";
  }

  if (complimentary.has(seat.key)) return "complimentary";
  if (occupied.has(seat.key)) return "bought";
  if (seat.availability !== "sale" || !seat.selectable) return "held";
  if (selected.has(seat.key)) return "selected";
  return "free";
}

function seatTitle(seat: ConcertSeat, state: SeatState, mode: SeatMapMode): string {
  if (state === "unavailable") return `${seat.label} — недоступно`;
  if (state === "bought") return `${seat.label} — куплено`;
  if (state === "complimentary") return `${seat.label} — пригласительный`;
  if (state === "held" && mode === "sale") {
    return `${seat.label} — закрыто, нажмите, чтобы открыть продажу`;
  }
  if (state === "held") return `${seat.label} — занято`;
  if (state === "free" && mode === "sale") {
    return `${seat.label} — в продаже, нажмите, чтобы закрыть`;
  }
  if (state === "free" && mode === "staff") {
    return `${seat.label} — свободно, нажмите, чтобы выдать пригласительный`;
  }
  return seat.priceCents > 0
    ? `${seat.label} — ${seat.priceCents / 100} BYN`
    : seat.label;
}

function RowBadge({ n }: { n: number }) {
  return <span className="hl-row-badge">{n}</span>;
}

function SeatButton({
  seat,
  occupied,
  complimentary,
  selected,
  onToggle,
  disabled,
  mode,
}: {
  seat: ConcertSeat;
  occupied: Set<string>;
  complimentary: Set<string>;
  selected: Set<string>;
  onToggle: (key: string) => void;
  disabled?: boolean;
  mode: SeatMapMode;
}) {
  const state = seatState(seat, occupied, complimentary, selected, mode);
  const staffClickable = mode === "sale" ? state === "free" || state === "held" : state === "free";
  const clickDisabled = Boolean(
    disabled ||
      (mode === "buy"
        ? occupied.has(seat.key) || complimentary.has(seat.key) || !seat.selectable
        : !staffClickable),
  );

  return (
    <button
      type="button"
      className={`hl-seat hl-seat--${state}`}
      aria-label={seat.label}
      aria-pressed={state === "selected"}
      disabled={clickDisabled}
      title={seatTitle(seat, state, mode)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onToggle(seat.key)}
    >
      {seat.seat}
    </button>
  );
}

function SectorColumn({
  byKey,
  sector,
  row,
  occupied,
  complimentary,
  selected,
  onToggle,
  disabled,
  mode,
}: {
  byKey: Map<string, ConcertSeat>;
  sector: HallSector;
  row: number;
  occupied: Set<string>;
  complimentary: Set<string>;
  selected: Set<string>;
  onToggle: (key: string) => void;
  disabled?: boolean;
  mode: SeatMapMode;
}) {
  const count = hallRowSeatCount(row);
  // В обоих секторах номера мест растут снизу вверх:
  // сверху вниз это [count, count-1, ..., 1].
  const seatNumbers = Array.from({ length: count }, (_, i) => count - i);

  return (
    <div
      className={`hl-col hl-col--${sector.toLowerCase()}${row === 16 ? " hl-col--after-back" : ""}${row >= 17 ? " hl-col--back" : ""}`}
    >
      {sector === "B" ? <RowBadge n={row} /> : null}
      {seatNumbers.map((num) => {
        const seat = byKey.get(`${sector}:${row}:${num}`);
        if (!seat) return null;
        return (
          <SeatButton
            key={seat.key}
            seat={seat}
            occupied={occupied}
            complimentary={complimentary}
            selected={selected}
            onToggle={onToggle}
            disabled={disabled}
            mode={mode}
          />
        );
      })}
      {sector === "A" ? <RowBadge n={row} /> : null}
    </div>
  );
}

export function HallSeatMap({
  seats,
  occupied,
  complimentary = EMPTY_SET,
  selected,
  onToggle,
  disabled,
  mode = "buy",
}: HallSeatMapProps) {
  const byKey = useMemo(() => new Map(seats.map((seat) => [seat.key, seat])), [seats]);

  return (
    <div className="hl-map" role="group" aria-label="Схема зала">
      <div className="hl-map__board">
        {/* Серый зал слева */}
        <div className="hl-floor" aria-hidden="true" />

        {/* Белые технические вырезы в левых углах */}
        <div className="hl-cutout hl-cutout--top" aria-hidden="true" />
        <div className="hl-cutout hl-cutout--bottom" aria-hidden="true" />

        {/* Сцена справа */}
        <div className="hl-stage">
          <span className="hl-stage__label">СЦЕНА</span>
        </div>

        {/* Подписи секторов слева и справа */}
        <span className="hl-sector-label hl-sector-label--b-left" aria-hidden="true">
          СЕКТОР B
        </span>
        <span className="hl-sector-label hl-sector-label--a-left" aria-hidden="true">
          СЕКТОР A
        </span>
        <span className="hl-sector-label hl-sector-label--b-right" aria-hidden="true">
          СЕКТОР B
        </span>
        <span className="hl-sector-label hl-sector-label--a-right" aria-hidden="true">
          СЕКТОР A
        </span>

        {/* Сетка мест: Сектор B (сверху) и Сектор A (снизу) */}
        <div className="hl-sectors">
          <div className="hl-sector-block hl-sector-block--b">
            {HALL_ALL_ROWS.map((row) => (
              <SectorColumn
                key={`B-${row}`}
                byKey={byKey}
                sector="B"
                row={row}
                occupied={occupied}
                complimentary={complimentary}
                selected={selected}
                onToggle={onToggle}
                disabled={disabled}
                mode={mode}
              />
            ))}
          </div>

          <div className="hl-aisle" aria-hidden="true" />

          <div className="hl-sector-block hl-sector-block--a">
            {HALL_ALL_ROWS.map((row) => (
              <SectorColumn
                key={`A-${row}`}
                byKey={byKey}
                sector="A"
                row={row}
                occupied={occupied}
                complimentary={complimentary}
                selected={selected}
                onToggle={onToggle}
                disabled={disabled}
                mode={mode}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
