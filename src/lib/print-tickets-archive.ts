import { qrToPng } from "@/lib/qr-png";
import * as XLSX from "xlsx";
import { zipSync } from "fflate";
import { loadPrintTicketsForPdf, PrintTicketError, type IssuedPrintTicket } from "@/lib/print-tickets";
import { PRINT_TICKET_POOL_LIST } from "@/lib/print-ticket-pools";

export type PrintArchivePackage = {
  id: 1 | 2;
  label: string;
  fromSerial: number;
  toSerial: number;
  /** Префикс серии: VB00001, DB05001 и т.д. */
  seriesPrefix: string;
};

/**
 * Сторона PNG с QR в архиве: зона QR в макете билета «Дом Рождества» (PSD, 300 DPI)
 * — 271×271 px ≈ 22.9 мм. PNG кладётся в зону 1:1.
 */
export const PRINT_ARCHIVE_QR_PX = 271;

/** Максимум билетов в архиве по произвольному диапазону (как и для PDF). */
export const PRINT_ARCHIVE_RANGE_MAX = 1000;

export const PRINT_ARCHIVE_PACKAGES: readonly PrintArchivePackage[] = PRINT_TICKET_POOL_LIST.map((pool) => ({
  id: pool.id,
  label: `Пакет #${pool.id}`,
  fromSerial: pool.fromSerial,
  toSerial: pool.toSerial,
  seriesPrefix: pool.seriesPrefix,
}));

export function getPrintArchivePackage(id: number): PrintArchivePackage | null {
  return PRINT_ARCHIVE_PACKAGES.find((p) => p.id === id) ?? null;
}

export async function buildPrintTicketsArchiveFromTickets(
  tickets: IssuedPrintTicket[],
  sheetName?: string,
): Promise<{
  zip: Uint8Array;
  count: number;
  fromLabel: string;
  toLabel: string;
}> {
  if (tickets.length === 0) {
    throw new PrintTicketError("NOT_FOUND", "Печатные билеты в этом диапазоне не найдены.");
  }

  const pngs = tickets.map(
    (t) => new Uint8Array(qrToPng(t.qrUrl, { sizePx: PRINT_ARCHIVE_QR_PX })),
  );

  const rows = tickets.map((t) => [t.serialLabel, t.seriesCode, t.displayCode]);
  const ws = XLSX.utils.aoa_to_sheet(rows);
  // Колонки — текст, чтобы Excel не обрезал ведущие нули.
  rows.forEach((_, r) => {
    for (let c = 0; c < 3; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell) cell.t = "s";
    }
  });
  ws["!cols"] = [{ wch: 12 }, { wch: 12 }, { wch: 16 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName ?? "Билеты");
  const xlsx = new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);

  // Диапазон в именах — по реально найденным билетам, а не по запрошенным границам.
  const fromLabel = tickets[0]!.serialLabel;
  const toLabel = tickets[tickets.length - 1]!.serialLabel;
  const files: Record<string, Uint8Array> = {
    [`tickets_${fromLabel}-${toLabel}.xlsx`]: xlsx,
  };
  tickets.forEach((t, i) => {
    files[`png/${t.serialLabel}.png`] = pngs[i]!;
  });

  // PNG уже сжат, поэтому кладём без повторного сжатия.
  const zip = zipSync(files, { level: 0 });
  return { zip, count: tickets.length, fromLabel, toLabel };
}

/**
 * ZIP по диапазону порядковых номеров: Excel без шапки
 * (порядковый номер, серия VB/DB, индивидуальный номер QR)
 * и папка `png/` с файлами `00001.png` … по порядковому номеру.
 * В архив попадают только реально существующие билеты диапазона.
 */
export async function buildPrintTicketsArchive(range: {
  fromSerial: number;
  toSerial: number;
  /** Имя листа Excel. */
  sheetName?: string;
}): Promise<{
  zip: Uint8Array;
  count: number;
  fromLabel: string;
  toLabel: string;
}> {
  const tickets = await loadPrintTicketsForPdf({
    fromSerial: range.fromSerial,
    toSerial: range.toSerial,
  });
  return buildPrintTicketsArchiveFromTickets(tickets, range.sheetName);
}

/** Архив целого пакета (все созданные билеты его диапазона). */
export function buildPrintTicketsPackageArchive(pkg: PrintArchivePackage) {
  return buildPrintTicketsArchive({
    fromSerial: pkg.fromSerial,
    toSerial: pkg.toSerial,
    sheetName: `Пакет ${pkg.id}`,
  });
}
