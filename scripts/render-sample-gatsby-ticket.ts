/**
 * Пример билета «Ночь в стиле Гэтсби» по макету Figma DR_797x1123_fin.
 * Запуск: `npx tsx scripts/render-sample-gatsby-ticket.ts [out.pdf]`
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildTicketPdf } from "../src/lib/pdf-ticket";
import { GATSBY_EVENT } from "../src/lib/gatsby/event";

async function main() {
  const out =
    process.argv[2] ?? join(process.cwd(), "tmp", "sample-gatsby-ticket.pdf");
  mkdirSync(dirname(out), { recursive: true });

  const buf = await buildTicketPdf({
    title: GATSBY_EVENT.title,
    startsAt: new Date(`${GATSBY_EVENT.date}T${GATSBY_EVENT.time}:00+03:00`),
    slotKind: GATSBY_EVENT.kind,
    amountCents: GATSBY_EVENT.dressCodeCents,
    currency: "BYN",
    orderId: "CLXXXXXXXXXXXXXXXXXXXX",
    qrUrl: "https://dei-tickets.onrender.com/staff/quick?t=DEMO_GATSBY",
    ticketTierLabel: "Dress-code Гэтсби",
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
