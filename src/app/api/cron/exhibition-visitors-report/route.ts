import { NextResponse } from "next/server";
import { dateKeyInTz, getExhibitionTimezone, wallDayUtcRange } from "@/lib/exhibition-time";
import { prisma } from "@/lib/prisma";
import { DOM_ROZHDESTVA_SLOT_KIND } from "@/lib/slot-kind";
import { sendTelegramMessage } from "@/lib/telegram";

/**
 * Отправляет в Telegram, сколько людей сегодня прошло через сканер на «Дом Рождества».
 * Вызывается cron на VPS в 23:00 (Europe/Minsk).
 * Авторизация: `Authorization: Bearer <CRON_SECRET>`.
 * `?dryRun=1` возвращает текст, ничего не отправляя.
 */
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: "CRON_SECRET is not configured" },
      { status: 503 },
    );
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const tz = getExhibitionTimezone();
  const day = wallDayUtcRange(dateKeyInTz(new Date(), tz), tz);
  if (!day) {
    return NextResponse.json({ ok: false, error: "INVALID_DATE" }, { status: 500 });
  }

  // usedById заполняет только сканер; отметка «Клиент прошёл» в админке оставляет его пустым.
  // Один QR может быть на группу, поэтому считаем людей, а не билеты.
  const scanned = await prisma.ticket.aggregate({
    _sum: { admissionCount: true },
    where: {
      usedAt: { gte: day.start, lte: day.end },
      usedById: { not: null },
      order: { slot: { kind: DOM_ROZHDESTVA_SLOT_KIND } },
    },
  });
  const people = scanned._sum.admissionCount ?? 0;
  const text = `Сегодня на выставку через сканер прошло людей: ${people}`;

  if (new URL(req.url).searchParams.get("dryRun") === "1") {
    return NextResponse.json({ ok: true, dryRun: true, text });
  }

  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.GATSBY_REPORT_CHAT_ID?.trim();
  if (!token || !chatId) {
    return NextResponse.json(
      { ok: false, error: "TELEGRAM_BOT_TOKEN or GATSBY_REPORT_CHAT_ID is not configured" },
      { status: 503 },
    );
  }

  try {
    await sendTelegramMessage({ token, chatId, text });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[cron/exhibition-visitors-report] failed", { message });
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
