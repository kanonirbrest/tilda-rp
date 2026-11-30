import { adminCorsHeaders, jsonWithCors, requireAdmin } from "@/lib/admin-api";
import { PrintTicketError } from "@/lib/print-tickets";
import {
  buildPrintTicketsArchive,
  buildPrintTicketsPackageArchive,
  getPrintArchivePackage,
  PRINT_ARCHIVE_RANGE_MAX,
} from "@/lib/print-tickets-archive";

export const maxDuration = 300;

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: adminCorsHeaders(req) });
}

/**
 * GET ?from=N&to=M — ZIP с Excel и PNG с QR для билетов этого диапазона (например, последней партии).
 * GET ?package=1|2 — то же для всего пакета.
 */
export async function GET(req: Request) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  const url = new URL(req.url);
  const fromParam = url.searchParams.get("from");
  const toParam = url.searchParams.get("to");

  try {
    let result: Awaited<ReturnType<typeof buildPrintTicketsArchive>>;
    if (fromParam != null || toParam != null) {
      const fromSerial = Number.parseInt(fromParam ?? "", 10);
      const toSerial = Number.parseInt(toParam ?? "", 10);
      if (!Number.isFinite(fromSerial) || !Number.isFinite(toSerial) || fromSerial < 1 || toSerial < fromSerial) {
        return jsonWithCors(req, { error: "BAD_RANGE", message: "Укажите from и to (номера билетов)." }, { status: 400 });
      }
      if (toSerial - fromSerial + 1 > PRINT_ARCHIVE_RANGE_MAX) {
        return jsonWithCors(
          req,
          { error: "RANGE_TOO_LARGE", message: `В одном архиве не больше ${PRINT_ARCHIVE_RANGE_MAX} билетов.` },
          { status: 400 },
        );
      }
      result = await buildPrintTicketsArchive({ fromSerial, toSerial });
    } else {
      const pkg = getPrintArchivePackage(Number.parseInt(url.searchParams.get("package") ?? "", 10));
      if (!pkg) {
        return jsonWithCors(
          req,
          { error: "BAD_PACKAGE", message: "Укажите from и to либо package: 1 или 2." },
          { status: 400 },
        );
      }
      result = await buildPrintTicketsPackageArchive(pkg);
    }

    const prefix = fromParam != null || toParam != null ? "print-tickets" : "print-tickets-package";
    const name = `${prefix}_${result.fromLabel}-${result.toLabel}.zip`;
    return new Response(Buffer.from(result.zip), {
      status: 200,
      headers: {
        ...adminCorsHeaders(req),
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    if (err instanceof PrintTicketError) {
      return jsonWithCors(req, { error: err.code, message: err.message }, { status: 404 });
    }
    console.error("[print-ticket] archive", err);
    return jsonWithCors(req, { error: "ARCHIVE_FAILED", message: "Не удалось собрать архив." }, { status: 503 });
  }
}
