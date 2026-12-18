/**
 * Выгрузка всех покупателей «Небо.Река» (slot.kind = NEBO_REKA) с оплаченным заказом
 * для Google Ads (Customer Match) и Facebook (Custom Audience).
 *
 * Согласие на рассылку НЕ фильтруется: выгружаются все покупатели.
 *
 * Запуск (нужен DATABASE_URL или PRODUCTION_DATABASE_URL в окружении):
 *   npx tsx scripts/export-nebo-reka-buyers.ts
 *
 * Результат: tmp/nebo-reka-buyers/
 *   google-ads-<дата>.csv — без строки заголовков, колонки:
 *     Email, Phone, First Name, Last Name (всё SHA-256, нижний регистр, телефон с +)
 *   facebook-<дата>.csv — с заголовками email,phone,fn,ln (SHA-256, телефон только цифры)
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { PAID_ORDER_WHERE } from "../src/lib/customer-paid-orders";
import { applyDevelopmentProductionDatabaseUrl } from "../src/lib/resolve-database-url";
import { NEBO_REKA_SLOT_KIND } from "../src/lib/slot-kind";

applyDevelopmentProductionDatabaseUrl();

if (!process.env.DATABASE_URL?.trim()) {
  console.error("Задайте DATABASE_URL (или PRODUCTION_DATABASE_URL) в окружении.");
  process.exit(1);
}

const prisma = new PrismaClient();

const GOOGLE_MIN_MATCHED = 100;
const FACEBOOK_MIN_CONTACTS = 1000;

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Пустое значение остаётся пустой ячейкой, а не хешем пустой строки. */
function hashOrEmpty(value: string): string {
  return value ? sha256(value) : "";
}

function normEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/** В базе телефон уже хранится в E.164 с плюсом (см. toE164Phone на витрине). */
function normPhoneE164(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits ? `+${digits}` : "";
}

function splitName(raw: string): { first: string; last: string } {
  const parts = raw
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .split(" ")
    .filter(Boolean);
  if (parts.length === 0) return { first: "", last: "" };
  return { first: parts[0], last: parts.slice(1).join(" ") };
}

type BuyerRow = { email: string; phone: string; first: string; last: string };

async function main() {
  const customers = await prisma.customer.findMany({
    where: {
      orders: {
        // Учитываем только билеты без возврата: полный возврат даёт status REFUNDED,
        // при частичном заказ остаётся PAID, а возвращённые билеты имеют refundedAt.
        some: {
          ...PAID_ORDER_WHERE,
          slot: { kind: NEBO_REKA_SLOT_KIND },
          tickets: { some: { refundedAt: null } },
        },
      },
    },
    select: { name: true, email: true, phone: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });

  const seen = new Set<string>();
  const rows: BuyerRow[] = [];
  for (const c of customers) {
    const email = normEmail(c.email);
    const phone = normPhoneE164(c.phone);
    if (!email && !phone) continue;
    const key = email || phone;
    if (seen.has(key)) continue;
    seen.add(key);
    const { first, last } = splitName(c.name);
    rows.push({ email, phone, first, last });
  }

  const withEmail = rows.filter((r) => r.email).length;
  const withPhone = rows.filter((r) => r.phone).length;
  const withBoth = rows.filter((r) => r.email && r.phone).length;

  const outDir = path.join(process.cwd(), "tmp", "nebo-reka-buyers");
  mkdirSync(outDir, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);

  // Google Ads: без заголовка; Email, Phone, First Name, Last Name.
  const googleLines = rows.map((r) =>
    [
      hashOrEmpty(r.email),
      hashOrEmpty(r.phone),
      hashOrEmpty(r.first),
      hashOrEmpty(r.last),
    ].join(","),
  );
  const googlePath = path.join(outDir, `google-ads-${day}.csv`);
  writeFileSync(googlePath, googleLines.join("\n") + "\n", "utf8");

  // Facebook: с заголовками; телефон без плюса, только цифры.
  const facebookLines = [
    "email,phone,fn,ln",
    ...rows.map((r) =>
      [
        hashOrEmpty(r.email),
        hashOrEmpty(r.phone.replace(/\D/g, "")),
        hashOrEmpty(r.first),
        hashOrEmpty(r.last),
      ].join(","),
    ),
  ];
  const facebookPath = path.join(outDir, `facebook-${day}.csv`);
  writeFileSync(facebookPath, facebookLines.join("\n") + "\n", "utf8");

  console.log(`Покупателей «Небо.Река» с оплатой (уникальных): ${rows.length}`);
  console.log(`  с email: ${withEmail}, с телефоном: ${withPhone}, с обоими: ${withBoth}`);
  console.log(`Google Ads: ${googlePath}`);
  console.log(`Facebook:   ${facebookPath}`);

  if (rows.length < GOOGLE_MIN_MATCHED) {
    console.warn(`⚠ Google Ads требует минимум ${GOOGLE_MIN_MATCHED} сопоставленных пользователей — может не хватить.`);
  }
  if (rows.length < FACEBOOK_MIN_CONTACTS) {
    console.warn(`⚠ Facebook требует минимум ${FACEBOOK_MIN_CONTACTS} контактов — для аудитории может не хватить.`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
