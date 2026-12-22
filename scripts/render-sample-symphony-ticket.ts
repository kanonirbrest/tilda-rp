/**
 * Пример билета «Симфонический оркестр в Доме Рождества» по макету Figma DR_797x1123_fin.
 * Запуск: `npx tsx scripts/render-sample-symphony-ticket.ts [out.pdf]`
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildTicketPdf } from "../src/lib/pdf-ticket";
import { SYMPHONY_EVENT } from "../src/lib/hall/events";

async function main() {
  const out =
    process.argv[2] ?? join(process.cwd(), "tmp", "sample-symphony-ticket.pdf");
  mkdirSync(dirname(out), { recursive: true });

  const buf = await buildTicketPdf({
    title: SYMPHONY_EVENT.title,
    startsAt: new Date(`${SYMPHONY_EVENT.date}T${SYMPHONY_EVENT.time}:00+03:00`),
    slotKind: SYMPHONY_EVENT.kind,
    amountCents: 40_00,
    currency: "BYN",
    orderId: "CLXXXXXXXXXXXXXXXXXXXX",
    qrUrl: "https://dei-tickets.onrender.com/staff/quick?t=DEMO_SYMPHONY",
    ticketTierLabel: "Сектор B, ряд 5, место 12",
    admissionCount: 1,
  });

  writeFileSync(out, Buffer.from(buf));
  console.log("Записано:", out);
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
