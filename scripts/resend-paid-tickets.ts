/**
 * Повторная отправка билетов по оплаченным заказам за период.
 *
 *   npx tsx scripts/resend-paid-tickets.ts                       # dry-run: только список
 *   npx tsx scripts/resend-paid-tickets.ts --since 2026-12-06T00:00:00+03:00
 *   npx tsx scripts/resend-paid-tickets.ts --send                # реально отправить
 *   npx tsx scripts/resend-paid-tickets.ts --send --only <orderId>
 *
 * По умолчанию период — с начала сегодняшних суток по Минску. Пригласительные пропускаются.
 * Для --send нужны RESEND_API_KEY + RESEND_FROM (или SMTP_*) и NEXT_PUBLIC_APP_URL / публичный base URL
 * в окружении — те же, что на проде.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { applyDevelopmentProductionDatabaseUrl } from "../src/lib/resolve-database-url";
import { isOutboundMailConfigured } from "../src/lib/mail";
import { sendOrderTicketsEmail } from "../src/lib/send-order-tickets";

applyDevelopmentProductionDatabaseUrl();

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function startOfTodayMinsk(): Date {
  const now = new Date();
  const minsk = new Date(now.getTime() + 3 * 3600 * 1000);
  const y = minsk.getUTCFullYear();
  const m = String(minsk.getUTCMonth() + 1).padStart(2, "0");
  const d = String(minsk.getUTCDate()).padStart(2, "0");
  return new Date(`${y}-${m}-${d}T00:00:00+03:00`);
}

function mask(email: string): string {
  const at = email.indexOf("@");
  return at <= 0 ? "***" : `${email.slice(0, 2)}***${email.slice(at)}`;
}

const send = process.argv.includes("--send");
/** Повторный запуск не шлёт письма заказам, которые уже отправлены. --force — игнорировать журнал. */
const force = process.argv.includes("--force");
const sentLogPath = resolve(process.cwd(), "tmp/resend-paid-tickets-sent.json");

function loadSentLog(): Set<string> {
  if (force || !existsSync(sentLogPath)) return new Set();
  return new Set(JSON.parse(readFileSync(sentLogPath, "utf8")) as string[]);
}

function saveSentLog(ids: Set<string>): void {
  mkdirSync(dirname(sentLogPath), { recursive: true });
  writeFileSync(sentLogPath, JSON.stringify([...ids], null, 2));
}
const only = arg("--only");
const sinceRaw = arg("--since");
const since = sinceRaw ? new Date(sinceRaw) : startOfTodayMinsk();
if (Number.isNaN(since.getTime())) {
  console.error("Некорректный --since");
  process.exit(1);
}

const prisma = new PrismaClient();

async function main() {
  const allOrders = await prisma.order.findMany({
    where: {
      status: "PAID",
      complimentary: false,
      paidAt: { gte: since },
      ...(only ? { id: only } : {}),
    },
    orderBy: { paidAt: "asc" },
    select: {
      id: true,
      paidAt: true,
      customer: { select: { email: true } },
      slot: { select: { title: true, startsAt: true } },
      _count: { select: { tickets: true } },
    },
  });

  const sent = loadSentLog();
  const orders = allOrders.filter((o) => !sent.has(o.id));
  console.log(
    `Период: paidAt >= ${since.toISOString()}; заказов всего: ${allOrders.length}; ` +
      `уже отправлено ранее: ${allOrders.length - orders.length}; к отправке: ${orders.length}; ` +
      `режим: ${send ? "SEND" : "dry-run"}`,
  );
  for (const o of orders) {
    console.log(
      `${o.id}  ${o.paidAt?.toISOString()}  ${mask(o.customer.email)}  билетов: ${o._count.tickets}  ${o.slot.title}`,
    );
  }

  if (!send) {
    console.log("\nDry-run: письма не отправлялись. Добавьте --send для отправки.");
    return;
  }
  if (!isOutboundMailConfigured()) {
    console.error("Почта не настроена (RESEND_API_KEY + RESEND_FROM или SMTP_HOST). Отправка отменена.");
    process.exit(1);
  }

  let ok = 0;
  const failed: { id: string; message: string }[] = [];
  for (const o of orders) {
    try {
      await sendOrderTicketsEmail(o.id, o.customer.email);
      ok++;
      sent.add(o.id);
      saveSentLog(sent);
      console.log(`OK   ${o.id}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failed.push({ id: o.id, message });
      console.error(`FAIL ${o.id}: ${message}`);
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  console.log(`\nГотово: отправлено ${ok}, ошибок ${failed.length}`);
  if (failed.length) console.log(JSON.stringify(failed, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
