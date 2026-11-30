import { z } from "zod";
import { adminCorsHeaders, jsonWithCors, requireAdmin } from "@/lib/admin-api";
import { getRequestOrigin } from "@/lib/request-origin";
import {
  issuePrintTickets,
  PRINT_TICKET_ISSUE_MAX,
  PrintTicketError,
} from "@/lib/print-tickets";
import {
  buildPrintTicketsArchive,
  buildPrintTicketsPackageArchive,
  getPrintArchivePackage,
  PRINT_ARCHIVE_RANGE_MAX,
} from "@/lib/print-tickets-archive";
import { formatPrintSerial } from "@/lib/print-ticket-token";

export const maxDuration = 300;

const issueBody = z.object({
  count: z.number().int().min(1).max(PRINT_TICKET_ISSUE_MAX),
  tier: z.enum(["ADULT", "CHILD"]),
});

function zipHeaders(req: Request, extra?: Record<string, string>): Record<string, string> {
  return {
    ...adminCorsHeaders(req),
    "Content-Type": "application/zip",
    "Cache-Control": "private, no-store",
    "Access-Control-Expose-Headers": "Content-Disposition, X-Print-From-Serial, X-Print-To-Serial, X-Print-Tier",
    ...extra,
  };
}

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: adminCorsHeaders(req) });
}

/**
 * GET ?from=N&to=M — ZIP с Excel и PNG с QR для уже созданных билетов диапазона.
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
        ...zipHeaders(req),
        "Content-Disposition": `attachment; filename="${name}"`,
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

/**
 * POST { count, tier } — создать пачку (как «Сгенерировать») и сразу отдать ZIP с Excel + PNG QR.
 */
export async function POST(req: Request) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return jsonWithCors(req, { error: "BAD_JSON", message: "Некорректное тело" }, { status: 400 });
  }
  const parsed = issueBody.safeParse(json);
  if (!parsed.success) {
    return jsonWithCors(
      req,
      {
        error: "BAD_COUNT",
        message: `Укажите количество от 1 до ${PRINT_TICKET_ISSUE_MAX} и тип: взрослый или детский.`,
      },
      { status: 400 },
    );
  }

  let issued: Awaited<ReturnType<typeof issuePrintTickets>> | null = null;
  try {
    issued = await issuePrintTickets({
      count: parsed.data.count,
      tier: parsed.data.tier,
      baseUrl: getRequestOrigin(req),
    });
    const result = await buildPrintTicketsArchive({
      fromSerial: issued.fromSerial,
      toSerial: issued.toSerial,
    });
    const name = `print-tickets_${result.fromLabel}-${result.toLabel}.zip`;
    return new Response(Buffer.from(result.zip), {
      status: 201,
      headers: {
        ...zipHeaders(req, {
          "X-Print-From-Serial": String(issued.fromSerial),
          "X-Print-To-Serial": String(issued.toSerial),
          "X-Print-Tier": issued.tier,
        }),
        "Content-Disposition": `attachment; filename="${name}"`,
      },
    });
  } catch (err) {
    if (err instanceof PrintTicketError && !issued) {
      return jsonWithCors(req, { error: err.code, message: err.message }, { status: 400 });
    }
    if (issued) {
      const fromLabel = formatPrintSerial(issued.fromSerial);
      const toLabel = formatPrintSerial(issued.toSerial);
      console.error("[print-ticket] archive-after-issue", err);
      return jsonWithCors(
        req,
        {
          error: "ARCHIVE_FAILED",
          message: `Билеты созданы, номера ${fromLabel}–${toLabel}, но архив не собрался. Скачайте повторно.`,
          fromSerial: issued.fromSerial,
          toSerial: issued.toSerial,
          tier: issued.tier,
        },
        { status: 503 },
      );
    }
    console.error("[print-ticket] archive-issue", err);
    return jsonWithCors(req, { error: "ISSUE_FAILED", message: "Не удалось создать билеты." }, { status: 500 });
  }
}
