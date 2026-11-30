export type PrintTicketPoolTier = "ADULT" | "CHILD";

export type PrintTicketPool = {
  id: 1 | 2;
  tier: PrintTicketPoolTier;
  label: string;
  fromSerial: number;
  toSerial: number;
  seriesPrefix: string;
};

/**
 * Взрослые VB00001–VB05000, детские DB05001–DB10000.
 * Типы нумеруются независимо: 20 взрослых → следующая взрослая партия с 21,
 * детские при этом всегда с 5001.
 */
export const PRINT_TICKET_POOLS = {
  ADULT: {
    id: 1,
    tier: "ADULT",
    label: "взрослый",
    fromSerial: 1,
    toSerial: 5000,
    seriesPrefix: "VB",
  },
  CHILD: {
    id: 2,
    tier: "CHILD",
    label: "детский",
    fromSerial: 5001,
    toSerial: 10000,
    seriesPrefix: "DB",
  },
} as const satisfies Record<PrintTicketPoolTier, PrintTicketPool>;

export const PRINT_TICKET_POOL_LIST: readonly PrintTicketPool[] = [
  PRINT_TICKET_POOLS.ADULT,
  PRINT_TICKET_POOLS.CHILD,
];

export function getPrintTicketPool(tier: PrintTicketPoolTier): PrintTicketPool {
  return PRINT_TICKET_POOLS[tier];
}

export function printSeriesPrefixForTier(tier: PrintTicketPoolTier): string {
  return PRINT_TICKET_POOLS[tier].seriesPrefix;
}

/** Префикс серии по порядковому номеру (номера вне пакетов относятся к ближайшему). */
export function printSeriesPrefixForSerial(serial: number): string {
  const pool = PRINT_TICKET_POOL_LIST.find((p) => serial >= p.fromSerial && serial <= p.toSerial);
  if (pool) return pool.seriesPrefix;
  return serial < PRINT_TICKET_POOLS.ADULT.fromSerial ?
      PRINT_TICKET_POOLS.ADULT.seriesPrefix
    : PRINT_TICKET_POOLS.CHILD.seriesPrefix;
}

/** Следующий свободный номер в пуле: не ниже fromSerial и не ниже уже занятых. */
export function nextPrintSerialInPool(opts: {
  seqNext: number;
  occupiedMax: number | null;
  fromSerial: number;
}): number {
  let start = Math.max(opts.seqNext, opts.fromSerial);
  if (opts.occupiedMax != null && opts.occupiedMax >= start) {
    start = opts.occupiedMax + 1;
  }
  return start;
}

export function remainingInPrintPool(nextSerial: number, toSerial: number): number {
  return Math.max(0, toSerial - nextSerial + 1);
}
