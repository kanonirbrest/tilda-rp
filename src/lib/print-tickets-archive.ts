import { qrToPng } from "@/lib/qr-png";
import * as XLSX from "xlsx";
import { zipSync } from "fflate";
import { loadPrintTicketsForPdf } from "@/lib/print-tickets";
import { formatPrintSerial } from "@/lib/print-ticket-token";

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

export const PRINT_ARCHIVE_PACKAGES: readonly PrintArchivePackage[] = [
  { id: 1, label: "Пакет #1", fromSerial: 1, toSerial: 5000, seriesPrefix: "VB" },
  { id: 2, label: "Пакет #2", fromSerial: 5001, toSerial: 10000, seriesPrefix: "DB" },
];

export function getPrintArchivePackage(id: number): PrintArchivePackage | null {
  return PRINT_ARCHIVE_PACKAGES.find((p) => p.id === id) ?? null;
}

/**
 * ZIP: `package-N.xlsx` (порядковый номер, серия, индивидуальный номер QR)
 * и папка `png/` с файлами `00001.png` … по порядковому номеру.
 */
export async function buildPrintTicketsArchive(pkg: PrintArchivePackage): Promise<{
  zip: Uint8Array;
  count: number;
}> {
  const tickets = await loadPrintTicketsForPdf({
    fromSerial: pkg.fromSerial,
    toSerial: pkg.toSerial,
  });

  const pngs = tickets.map(
    (t) => new Uint8Array(qrToPng(t.qrUrl, { sizePx: PRINT_ARCHIVE_QR_PX })),
  );

  const rows = tickets.map((t) => [
    t.serialLabel,
    `${pkg.seriesPrefix}${t.serialLabel}`,
    t.displayCode,
  ]);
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
  XLSX.utils.book_append_sheet(wb, ws, `Пакет ${pkg.id}`);
  const xlsx = new Uint8Array(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer);

  const from = formatPrintSerial(pkg.fromSerial);
  const to = formatPrintSerial(pkg.toSerial);
  const files: Record<string, Uint8Array> = {
    [`package-${pkg.id}_${from}-${to}.xlsx`]: xlsx,
  };
  tickets.forEach((t, i) => {
    files[`png/${t.serialLabel}.png`] = pngs[i]!;
  });

  // PNG уже сжат, поэтому кладём без повторного сжатия.
  const zip = zipSync(files, { level: 0 });
  return { zip, count: tickets.length };
}
