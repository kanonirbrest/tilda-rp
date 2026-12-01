import { z } from "zod";
import { adminCorsHeaders, jsonWithCors, requireAdmin } from "@/lib/admin-api";
import { matchDomRozhdestvaSlots } from "@/lib/ticketpro-slot-match";
import { TicketproError } from "@/lib/ticketpro";

export async function OPTIONS(req: Request) {
  return new Response(null, { status: 204, headers: adminCorsHeaders(req) });
}

const bodySchema = z.object({ dryRun: z.boolean().optional() });

/**
 * Привязка сеансов Дома Рождества к мероприятиям Ticketpro.
 * POST { dryRun?: boolean }. По умолчанию dryRun=true: только проверка, без записи.
 */
export async function POST(req: Request) {
  const deny = await requireAdmin(req);
  if (deny) return deny;

  const raw = await req.json().catch(() => ({}));
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return jsonWithCors(req, { error: "BAD_REQUEST", message: "Некорректное тело запроса" }, { status: 400 });
  }
  const dryRun = parsed.data.dryRun ?? true;

  try {
    const result = await matchDomRozhdestvaSlots({ dryRun });
    return jsonWithCors(req, result);
  } catch (err) {
    if (err instanceof TicketproError) {
      // В ответ только код: без учётки, URL и session id.
      if (err.code === "NOT_CONFIGURED") {
        return jsonWithCors(req, { error: "NOT_CONFIGURED", message: "Ticketpro не настроен" }, { status: 400 });
      }
      console.error("[ticketpro-match] ", err.code);
      return jsonWithCors(req, { error: "TICKETPRO", message: "Ticketpro не ответил" }, { status: 502 });
    }
    console.error("[ticketpro-match] UNKNOWN");
    return jsonWithCors(req, { error: "INTERNAL", message: "Ошибка сопоставления" }, { status: 500 });
  }
}
