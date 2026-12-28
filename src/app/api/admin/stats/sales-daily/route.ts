import { adminCorsHeaders, jsonWithCors, requireAdmin } from "@/lib/admin-api";
import { querySalesDaily } from "@/lib/admin-sales-daily";
import { DOM_ROZHDESTVA_SLOT_KIND, parseOptionalSlotKind } from "@/lib/slot-kind";

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: adminCorsHeaders(req) });
}

export async function GET(req: Request) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  const url = new URL(req.url);
  const from = url.searchParams.get("from")?.trim() || null;
  const to = url.searchParams.get("to")?.trim() || null;
  const date = url.searchParams.get("date")?.trim() || null;
  const slotKind =
    parseOptionalSlotKind(url.searchParams.get("kind")) ?? DOM_ROZHDESTVA_SLOT_KIND;
  const dateByParam = url.searchParams.get("dateBy")?.trim().toLowerCase();
  const dateBy = dateByParam === "slot" ? "slot" : "purchase";
  const result = await querySalesDaily({
    fromYmd: from ?? date,
    toYmd: to ?? date,
    slotKind,
    dateBy,
  });
  if ("error" in result) {
    const message =
      result.error === "RANGE_TOO_LONG" ? "Период не длиннее 366 дней" : "Некорректная дата";
    return jsonWithCors(req, { error: "BAD_REQUEST", message }, { status: 400 });
  }

  return jsonWithCors(req, result);
}
