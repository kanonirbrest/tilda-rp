import { NextResponse } from "next/server";
import { createOrderCheckout } from "@/lib/create-order-checkout";
import { getRequestOrigin } from "@/lib/request-origin";
import { absoluteRedirectFromRequest, payHtmlError } from "@/lib/pay-http";
import { messageForResolveFailure } from "@/lib/resolve-checkout-messages";
import { ensureDomRozhdestvaSlots } from "@/lib/dom-rozhdestva/ensure-slots";
import { ensureGatsbySlot } from "@/lib/gatsby/ensure-slot";
import { resolveCheckoutSlot } from "@/lib/resolve-checkout-slot";
import { DOM_ROZHDESTVA_SLOT_KIND, GATSBY_DOM_ROZHDESTVA_SLOT_KIND, normalizeSlotKind } from "@/lib/slot-kind";
import { buildLinesFromCounts } from "@/lib/slot-pricing";
import {
  hasDateAndTimeInQuery,
  normalizeTicketCounts,
  parseTicketCountParam,
} from "@/lib/ticket-checkout-params";

/**
 * Прямой переход с Тильды: проверка слота в БД → заказ → редирект на bePaid или /success.
 * Пример:
 * /pay?date=2026-04-15&time=14:00&adult=2&child=0&concession=0&name=...&email=...&phone=...
 * Опционально: promo=КОД или promoCode=КОД
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const promoCode =
    searchParams.get("promo")?.trim() || searchParams.get("promoCode")?.trim() || undefined;
  const name = searchParams.get("name")?.trim() ?? "";
  const email = searchParams.get("email")?.trim() ?? "";
  const phone = searchParams.get("phone")?.trim() ?? "";

  if (!name) {
    return payHtmlError(400, "Укажите параметр name (имя из формы Тильды).");
  }
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return payHtmlError(400, "Укажите корректный параметр email.");
  }
  if (phone.length < 6) {
    return payHtmlError(400, "Укажите параметр phone (не короче 6 символов).");
  }

  const slotIdParam = searchParams.get("slotId");
  const slotKind = normalizeSlotKind(searchParams.get("slotKind"));
  const date = searchParams.get("date");
  const time = searchParams.get("time");
  const adult = parseTicketCountParam(searchParams.get("adult"));
  const child = parseTicketCountParam(searchParams.get("child"));
  const concession = parseTicketCountParam(searchParams.get("concession"));

  if (slotKind === DOM_ROZHDESTVA_SLOT_KIND) {
    await ensureDomRozhdestvaSlots();
  }
  if (slotKind === GATSBY_DOM_ROZHDESTVA_SLOT_KIND) {
    await ensureGatsbySlot();
  }

  const resolved = await resolveCheckoutSlot({
    slotId: slotIdParam,
    date,
    time,
    slotKind,
  });

  if (!resolved.ok) {
    return payHtmlError(404, messageForResolveFailure(resolved.code, "pay"));
  }

  const fromTilda = hasDateAndTimeInQuery(date, time);
  const countsNorm = normalizeTicketCounts(adult, child, concession, {
    requireCountsWhenDateTime: fromTilda,
  });
  if (!countsNorm.ok) {
    return payHtmlError(400, "Укажите количество билетов: adult, child и/или concession.");
  }
  const { adult: a, child: c, concession: co } = countsNorm.counts;

  const lines = buildLinesFromCounts(resolved.slot, { adult: a, child: c, concession: co });

  const result = await createOrderCheckout(
    {
      slotId: resolved.slot.id,
      name,
      email,
      phone,
      lines,
      promoCode,
    },
    getRequestOrigin(req),
  );

  if (!result.ok) {
    return payHtmlError(result.status, result.hint ?? result.message);
  }

  return NextResponse.redirect(absoluteRedirectFromRequest(req, result.redirectUrl), 302);
}
