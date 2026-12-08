import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createPublicTicketToken } from "@/lib/ticket-token";
import { BEPAID_SHOP_DEFAULT, createBepaidPayment } from "@/lib/bepaid";
import { fulfillPaidOrder } from "@/lib/fulfill-order";
import { applyPromoAtCheckout } from "@/lib/resolve-order-promo";
import type { Slot } from "@prisma/client";
import { getGardensSeatWithOverrides } from "@/lib/gardens-of-dreams/seat-map";
import {
  ensureGardensSlots,
  gardensSeatMapVariantForSlot,
  gardensSeatPriceOverridesForSlot,
  gardensSeatSaleOverridesForSlot,
} from "@/lib/gardens-of-dreams/ensure-slots";
import { ensureGardensPromos } from "@/lib/gardens-of-dreams/ensure-promo";
import { GARDENS_OF_DREAMS_SLOT_KIND, VIVALDI_CONCERT_SLOT_KIND } from "@/lib/slot-kind";
import { ensureVivaldiSlots, vivaldiSeatSaleOverridesForSlot } from "@/lib/vivaldi/ensure-slots";
import { ensureVivaldiComplimentaryPromo } from "@/lib/vivaldi/ensure-promo";
import { vivaldiVolumeDiscountCents } from "@/lib/vivaldi/pricing";
import { vivaldiDateForStartsAt, vivaldiVolumeDiscountApplies } from "@/lib/vivaldi/schedule";
import { testPayAmountCents } from "@/lib/test-pay-email";
import { getVivaldiSeatWithOverrides } from "@/lib/vivaldi/seat-map";
import {
  expireStalePendingOrdersAndReleaseSeats,
} from "@/lib/expire-pending-orders";
import {
  cancelOtherPendingOrdersForCustomerInTransaction,
  findOccupiedSeatKeysForCheckout,
  lockSeatKeysInTransaction,
  purgeInactiveSeatReservationsInTransaction,
} from "@/lib/seat-reservation-lock";
import {
  mapSeatCheckoutException,
  SeatUnavailableError,
} from "@/lib/seat-checkout-errors";
import { findOrCreateCustomerByEmail } from "@/lib/customer-upsert";
import type { CreateOrderCheckoutErr, CreateOrderCheckoutOk } from "@/lib/create-order-checkout";

export { SeatUnavailableError };

export type CreateSeatOrderCheckoutInput = {
  slotId: string;
  name: string;
  email: string;
  phone: string;
  seatKeys: string[];
  promoCode?: string | null;
};

async function createSeatReservations(
  tx: Prisma.TransactionClient,
  slotId: string,
  orderId: string,
  resolvedSeats: { key: string; label: string; priceCents: number }[],
): Promise<void> {
  for (const seat of resolvedSeats) {
    await tx.orderLine.create({
      data: {
        orderId,
        tier: "ADULT",
        quantity: 1,
        unitPriceCents: seat.priceCents,
      },
    });
    try {
      await tx.seatReservation.create({
        data: {
          slotId,
          orderId,
          seatKey: seat.key,
          seatLabel: seat.label,
          priceCents: seat.priceCents,
        },
      });
    } catch (e) {
      if (typeof e === "object" && e !== null && "code" in e && (e as { code: string }).code === "P2002") {
        throw new SeatUnavailableError([seat.key]);
      }
      throw e;
    }
    await tx.ticket.create({
      data: {
        orderId,
        publicToken: createPublicTicketToken(),
        tier: "ADULT",
        admissionCount: 1,
        seatKey: seat.key,
        seatLabel: seat.label,
      },
    });
  }
}

function resolveSeatsForSlot(
  slot: Slot,
  uniqueKeys: string[],
): { key: string; label: string; priceCents: number }[] | null {
  if (slot.kind === VIVALDI_CONCERT_SLOT_KIND) {
    const date = vivaldiDateForStartsAt(slot.startsAt);
    const saleOverrides = vivaldiSeatSaleOverridesForSlot(slot);
    const seats = uniqueKeys.map((key) => {
      const seat = getVivaldiSeatWithOverrides(key, date, saleOverrides);
      if (!seat?.selectable) return null;
      return { key: seat.key, label: seat.label, priceCents: seat.priceCents };
    });
    if (seats.some((s) => s == null)) return null;
    return seats as { key: string; label: string; priceCents: number }[];
  }

  if (slot.kind !== GARDENS_OF_DREAMS_SLOT_KIND) return null;

  const seatMapVariant = gardensSeatMapVariantForSlot(slot);
  const overrides = gardensSeatSaleOverridesForSlot(slot);
  const priceOverrides = gardensSeatPriceOverridesForSlot(slot);
  const seats = uniqueKeys.map((key) => {
    const seat = getGardensSeatWithOverrides(key, seatMapVariant, overrides, priceOverrides);
    if (!seat?.selectable) return null;
    return { key: seat.key, label: seat.label, priceCents: seat.priceCents };
  });
  if (seats.some((s) => s == null)) return null;
  return seats as { key: string; label: string; priceCents: number }[];
}

export async function createSeatOrderCheckout(
  input: CreateSeatOrderCheckoutInput,
  publicBaseUrl: string,
): Promise<CreateOrderCheckoutOk | CreateOrderCheckoutErr> {
  const uniqueKeys = [...new Set(input.seatKeys.map((k) => k.trim()).filter(Boolean))];
  if (uniqueKeys.length === 0) {
    return { ok: false, status: 400, message: "Выберите хотя бы одно место" };
  }

  const { name, email, phone } = input;
  const skipPayment = process.env.DEV_SKIP_PAYMENT === "true";

  try {
    await expireStalePendingOrdersAndReleaseSeats();
    await ensureGardensSlots();
    await ensureGardensPromos();
    await ensureVivaldiSlots();
    await ensureVivaldiComplimentaryPromo();

    const slot = await prisma.slot.findFirst({
      where: { id: input.slotId, active: true },
    });
    if (!slot || (slot.kind !== GARDENS_OF_DREAMS_SLOT_KIND && slot.kind !== VIVALDI_CONCERT_SLOT_KIND)) {
      return { ok: false, status: 404, message: "Сеанс не найден" };
    }

    const resolvedSeats = resolveSeatsForSlot(slot, uniqueKeys);
    if (!resolvedSeats) {
      return { ok: false, status: 400, message: "Некорректный выбор мест" };
    }
    const subtotalCents = resolvedSeats.reduce((sum, s) => sum + s.priceCents, 0);
    const volumeDiscountCents =
      slot.kind === VIVALDI_CONCERT_SLOT_KIND &&
      vivaldiVolumeDiscountApplies(vivaldiDateForStartsAt(slot.startsAt))
        ? vivaldiVolumeDiscountCents(resolvedSeats.length, subtotalCents)
        : 0;
    const pricedSubtotalCents = subtotalCents - volumeDiscountCents;

    let chargedAmountCents = pricedSubtotalCents;

    const orderId = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw(Prisma.sql`SELECT id FROM "Slot" WHERE id = ${slot.id} FOR UPDATE`);

      await lockSeatKeysInTransaction(tx, slot.id, uniqueKeys);
      await purgeInactiveSeatReservationsInTransaction(tx, slot.id, uniqueKeys);
      await cancelOtherPendingOrdersForCustomerInTransaction(tx, slot.id, email);

      const occupied = await findOccupiedSeatKeysForCheckout(tx, slot.id, uniqueKeys);
      if (occupied.length > 0) {
        throw new SeatUnavailableError(occupied);
      }

      const rawPromo = input.promoCode?.trim();
      const promoApplied = rawPromo
        ? await applyPromoAtCheckout(tx, {
            promoRaw: rawPromo,
            subtotalCents: pricedSubtotalCents,
            slot,
            skipPayment,
          })
        : {
            discountCents: 0,
            amountCents: pricedSubtotalCents,
            promoCodeId: null,
            clubPromoCode: null,
            clubPromoTelegramUserId: null,
          };

      let amountCents = promoApplied.amountCents;
      const testPay = testPayAmountCents(email, amountCents);
      if (testPay != null) amountCents = testPay;
      const discountCents = subtotalCents - amountCents;
      const { promoCodeId, clubPromoCode, clubPromoTelegramUserId } = promoApplied;
      chargedAmountCents = amountCents;

      const customer = await findOrCreateCustomerByEmail(tx, {
        name,
        email,
        phone,
      });

      const order = await tx.order.create({
        data: {
          slotId: slot.id,
          customerId: customer.id,
          subtotalCents,
          discountCents,
          amountCents,
          currency: slot.currency,
          status: "PENDING",
          promoCodeId,
          clubPromoCode,
          clubPromoTelegramUserId,
        },
      });

      await createSeatReservations(tx, slot.id, order.id, resolvedSeats);

      return order.id;
    });

    if (!skipPayment && chargedAmountCents > 0) {
      // Прогреваем Chromium, пока покупатель на bePaid, чтобы PDF после оплаты не ждал холодного старта.
      void import("@/lib/ticket-pdf-playwright")
        .then((m) => m.warmupChromium())
        .catch((err) => console.error("[checkout] warmup chromium", err));
    }

    if (skipPayment || chargedAmountCents === 0) {
      await fulfillPaidOrder(orderId);
      return {
        ok: true,
        orderId,
        redirectUrl: `/success?orderId=${encodeURIComponent(orderId)}`,
      };
    }

    try {
      const pay = await createBepaidPayment({
        orderId,
        amountCents: chargedAmountCents,
        currency: slot.currency,
        description: `${slot.title} — ${slot.startsAt.toISOString()}`,
        customerEmail: email.trim(),
        customerName: name,
        publicBaseUrl,
        shop: BEPAID_SHOP_DEFAULT,
      });
      await prisma.order.update({
        where: { id: orderId },
        data: { bepaidUid: pay.bepaidUid, bepaidShop: BEPAID_SHOP_DEFAULT },
      });
      return { ok: true, orderId, redirectUrl: pay.redirectUrl };
    } catch (e) {
      if (e instanceof Error && e.message === "BEPAID_NOT_CONFIGURED") {
        return {
          ok: false,
          status: 503,
          message: "Оплата не настроена",
          hint: "Укажите BEPAID_SHOP_ID и BEPAID_SECRET_KEY или DEV_SKIP_PAYMENT=true",
        };
      }
      return { ok: false, status: 502, message: "Не удалось создать платёж", hint: "Не удалось перейти к оплате. Попробуйте ещё раз через минуту.", error: "PAYMENT_CREATE_FAILED" };
    }
  } catch (e) {
    return mapSeatCheckoutException(e);
  }
}
