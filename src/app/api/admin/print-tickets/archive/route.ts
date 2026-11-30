import { adminCorsHeaders, jsonWithCors, requireAdmin } from "@/lib/admin-api";
import { PrintTicketError } from "@/lib/print-tickets";
import { buildPrintTicketsArchive, getPrintArchivePackage } from "@/lib/print-tickets-archive";
import { formatPrintSerial } from "@/lib/print-ticket-token";

export const maxDuration = 300;

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: adminCorsHeaders(req) });
}

/** GET ?package=1|2 — ZIP с Excel и PNG с QR для печатных билетов пакета. */
export async function GET(req: Request) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  const url = new URL(req.url);
  const pkg = getPrintArchivePackage(Number.parseInt(url.searchParams.get("package") ?? "", 10));
  if (!pkg) {
    return jsonWithCors(req, { error: "BAD_PACKAGE", message: "package: 1 или 2." }, { status: 400 });
  }

  try {
    const { zip } = await buildPrintTicketsArchive(pkg);
    const name = `print-tickets-package-${pkg.id}_${formatPrintSerial(pkg.fromSerial)}-${formatPrintSerial(pkg.toSerial)}.zip`;
    return new Response(Buffer.from(zip), {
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
      return jsonWithCors(
        req,
        { error: err.code, message: `${pkg.label}: билеты ${formatPrintSerial(pkg.fromSerial)}–${formatPrintSerial(pkg.toSerial)} ещё не созданы.` },
        { status: 404 },
      );
    }
    console.error("[print-ticket] archive", err);
    return jsonWithCors(req, { error: "ARCHIVE_FAILED", message: "Не удалось собрать архив." }, { status: 503 });
  }
}
