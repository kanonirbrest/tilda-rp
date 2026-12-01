import { z } from "zod";
import { adminCorsHeaders, jsonWithCors, requireAdmin } from "@/lib/admin-api";
import { getRequestOrigin } from "@/lib/request-origin";
import {
  loadPrintTicketsForPdf,
  previewPrintTickets,
  PRINT_TICKET_ISSUE_MAX,
  PrintTicketError,
  printTicketSheetTierLabel,
  type IssuedPrintTicket,
} from "@/lib/print-tickets";
import { renderDomRozhdestvaPrintBatchPdf } from "@/lib/ticket-pdf-dom-rozhdestva";

export const maxDuration = 300;

const previewBody = z.object({
  count: z.number().int().min(1).max(PRINT_TICKET_ISSUE_MAX),
  tier: z.enum(["ADULT", "CHILD"]),
  test: z.literal(true),
});

function pdfResponse(req: Request, pdf: Uint8Array, tickets: IssuedPrintTicket[], test: boolean): Response {
  const from = tickets[0]!.serialLabel;
  const to = tickets[tickets.length - 1]!.serialLabel;
  const name = test ? `print-tickets-test-${from}-${to}.pdf` : `print-tickets-${from}-${to}.pdf`;
  return new Response(Buffer.from(pdf), {
    status: 200,
    headers: {
      ...adminCorsHeaders(req),
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "Access-Control-Expose-Headers":
        "Content-Disposition, X-Print-From-Serial, X-Print-To-Serial, X-Print-Tier, X-Print-Test",
      "X-Print-From-Serial": String(tickets[0]!.serial),
      "X-Print-To-Serial": String(tickets[tickets.length - 1]!.serial),
      "X-Print-Tier": tickets[0]!.tier,
      ...(test ? { "X-Print-Test": "1" } : {}),
    },
  });
}

async function renderTicketsPdf(tickets: IssuedPrintTicket[]): Promise<Uint8Array> {
  return renderDomRozhdestvaPrintBatchPdf(
    tickets.map((t) => ({
      qrUrl: t.qrUrl,
      serialLabel: t.serialLabel,
      displayCode: t.displayCode,
      tierLabel: printTicketSheetTierLabel(t.tier),
    })),
  );
}

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: adminCorsHeaders(req) });
}

export async function GET(req: Request) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  const url = new URL(req.url);
  const fromSerial = Number.parseInt(url.searchParams.get("from") ?? "", 10);
  const toSerial = Number.parseInt(url.searchParams.get("to") ?? "", 10);
  if (!Number.isFinite(fromSerial) || !Number.isFinite(toSerial) || fromSerial < 1 || toSerial < fromSerial) {
    return jsonWithCors(req, { error: "BAD_RANGE", message: "Укажите from и to (номера билетов)." }, { status: 400 });
  }
  if (toSerial - fromSerial + 1 > 1000) {
    return jsonWithCors(req, { error: "BAD_RANGE", message: "За один файл не больше 1000 билетов." }, { status: 400 });
  }

  try {
    const tickets = await loadPrintTicketsForPdf({ fromSerial, toSerial });
    const pdf = await renderTicketsPdf(tickets);
    return pdfResponse(req, pdf, tickets, false);
  } catch (err) {
    if (err instanceof PrintTicketError) {
      return jsonWithCors(req, { error: err.code, message: err.message }, { status: 404 });
    }
    console.error("[print-ticket] pdf", err);
    return jsonWithCors(req, { error: "PDF_FAILED", message: "Не удалось собрать PDF." }, { status: 503 });
  }
}

/** Тестовый PDF: файл без записи билетов и без сдвига счётчика. */
export async function POST(req: Request) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return jsonWithCors(req, { error: "BAD_JSON", message: "Некорректное тело" }, { status: 400 });
  }
  const parsed = previewBody.safeParse(json);
  if (!parsed.success) {
    return jsonWithCors(
      req,
      { error: "BAD_COUNT", message: "Тестовый PDF собирается только с галочкой «Тестовая выгрузка»." },
      { status: 400 },
    );
  }

  try {
    const preview = await previewPrintTickets({
      count: parsed.data.count,
      tier: parsed.data.tier,
      baseUrl: getRequestOrigin(req),
    });
    const pdf = await renderTicketsPdf(preview.tickets);
    return pdfResponse(req, pdf, preview.tickets, true);
  } catch (err) {
    if (err instanceof PrintTicketError) {
      return jsonWithCors(req, { error: err.code, message: err.message }, { status: 400 });
    }
    console.error("[print-ticket] pdf-preview", err);
    return jsonWithCors(
      req,
      { error: "PDF_FAILED", message: "Не удалось собрать тестовый PDF. В базу ничего не записано." },
      { status: 503 },
    );
  }
}
