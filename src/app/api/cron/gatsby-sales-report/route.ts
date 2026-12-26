import { NextResponse } from "next/server";
import { querySalesStats } from "@/lib/admin-sales-stats";
import { GATSBY_EVENT } from "@/lib/gatsby/event";
import { buildGatsbySalesReportMessage } from "@/lib/gatsby/sales-report-message";
import { SYMPHONY_EVENT } from "@/lib/hall/events";
import { prisma } from "@/lib/prisma";
import { DOM_ROZHDESTVA_SLOT_KIND } from "@/lib/slot-kind";
import { sendTelegramMessage } from "@/lib/telegram";

/**
 * Отправляет в Telegram статистику продаж «Ночи в стиле Гэтсби»,
 * «Симфонического оркестра» и общий итог проданных билетов «Дома Рождества».
 * Вызывается cron на VPS в 14:00 и 20:00 (Europe/Minsk).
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

  const [gatsbyStats, symphonyStats, domRozhdestvaSoldTotal] = await Promise.all([
    querySalesStats({
      dateYmd: GATSBY_EVENT.date,
      slotKind: GATSBY_EVENT.kind,
    }),
    querySalesStats({
      dateYmd: SYMPHONY_EVENT.date,
      slotKind: SYMPHONY_EVENT.kind,
    }),
    prisma.ticket.count({
      where: {
        refundedAt: null,
        order: {
          status: "PAID",
          slot: { kind: DOM_ROZHDESTVA_SLOT_KIND },
        },
      },
    }),
  ]);
  if ("error" in gatsbyStats) {
    return NextResponse.json({ ok: false, error: gatsbyStats.error }, { status: 500 });
  }
  if ("error" in symphonyStats) {
    return NextResponse.json({ ok: false, error: symphonyStats.error }, { status: 500 });
  }
  const text = buildGatsbySalesReportMessage(
    gatsbyStats,
    symphonyStats,
    domRozhdestvaSoldTotal,
  );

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
    console.error("[cron/gatsby-sales-report] failed", { message });
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
