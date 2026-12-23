import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { formatMinorUnits } from "@/lib/money";
import { getExhibitionTimezone, dateKeyInTz, formatWallDateLongRu, timeKeyInTz } from "@/lib/exhibition-time";
import { isGatsbySlotKind } from "@/lib/gatsby/event";
import {
  DOM_ROZHDESTVA_TICKET_LEGAL_BLOCK,
  SYMPHONY_DOM_ROZHDESTVA_TICKET_LEGAL_BLOCK,
} from "@/lib/ticket-legal-default";
import { hallEventByKind } from "@/lib/hall/events";
import { DOM_ROZHDESTVA_SLOT_KIND } from "@/lib/slot-kind";
import type { TicketPdfInput } from "./ticket-html-build";

const ASSET_DIR = ["assets", "tickets", "dom-rozhdestva"] as const;
const FONT_DIR = ["assets", "fonts", "cy-grotesk-grand"] as const;

function assetSearchRoots(): string[] {
  const cwd = process.cwd();
  const fromThisFile = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const envRoot = process.env.TICKET_ASSETS_ROOT?.trim();
  const roots = [cwd, fromThisFile, join(cwd, "dei-tickets")];
  if (envRoot && existsSync(envRoot)) roots.unshift(envRoot);
  return [...new Set(roots)];
}

function resolveFirstExisting(rel: string[]): string | null {
  for (const root of assetSearchRoots()) {
    const p = join(root, ...rel);
    if (existsSync(p)) return p;
  }
  return null;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function sanitizeForPdfText(s: string): string {
  return s
    .replace(/[\u200B-\u200D\uFEFF\u2060]/g, "")
    .replace(/\u00AD/g, "")
    .replace(/[\u202A-\u202E]/g, "")
    .trim();
}

function fileToDataUrl(absPath: string): string {
  const buf = readFileSync(absPath);
  const ext = absPath.split(".").pop()?.toLowerCase();
  const mime =
    ext === "png" ? "image/png" :
    ext === "jpg" || ext === "jpeg" ? "image/jpeg" :
    ext === "webp" ? "image/webp" :
    ext === "svg" ? "image/svg+xml" :
    ext === "woff2" ? "font/woff2" :
    ext === "woff" ? "font/woff" :
    ext === "ttf" ? "font/ttf" :
    ext === "otf" ? "font/otf" :
    "application/octet-stream";
  if (mime === "image/svg+xml") {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buf.toString("utf8"))}`;
  }
  return `data:${mime};base64,${buf.toString("base64")}`;
}

function assetDataUrl(...name: string[]): string | null {
  const p = resolveFirstExisting([...ASSET_DIR, ...name]);
  return p ? fileToDataUrl(p) : null;
}

function fontFace(weight: 400 | 700, fileName: string): string {
  const p = resolveFirstExisting([...FONT_DIR, fileName]);
  if (!p) return "";
  const src = fileToDataUrl(p);
  return `@font-face {
  font-family: "Cy Grotesk Grand";
  src: url(${src}) format("opentype");
  font-weight: ${weight};
  font-style: normal;
  font-display: block;
}
`;
}

function cyGroteskFaces(): string {
  const css = fontFace(400, "CyGrotesk-GrandRegular.otf") + fontFace(700, "CyGrotesk-GrandBold.otf");
  if (!css) {
    console.warn(
      "[ticket-pdf] Cy Grotesk Grand Regular/Bold OTF не найдены в assets/fonts/cy-grotesk-grand/",
    );
  }
  return css;
}

function formatDateDot(d: Date, tz: string): string {
  const key = dateKeyInTz(d, tz);
  const [y, m, day] = key.split("-");
  if (!y || !m || !day) return "";
  return `${day}.${m}.${y}`;
}

function formatPrice(isoMinor: number, currency: string): string {
  return sanitizeForPdfText(formatMinorUnits(isoMinor, currency).toUpperCase().replace(/\.00(?=\s)/, ""));
}

function concertTitleHtml(title: string): string {
  const marker = " в ";
  const i = title.indexOf(marker);
  if (i <= 0) return escapeHtml(sanitizeForPdfText(title));
  return `${escapeHtml(sanitizeForPdfText(title.slice(0, i)))}<br/>${escapeHtml(sanitizeForPdfText(title.slice(i + 1)))}`;
}

function legalHtml(block: string): string {
  return block.trim()
    .split(/\n+/)
    .filter(Boolean)
    .map((p, i, arr) => {
      const last = i === arr.length - 1 ? " legal-p--last" : "";
      return `<p class="legal-p${last}">${escapeHtml(sanitizeForPdfText(p))}</p>`;
    })
    .join("");
}

function img(src: string | null, className: string, extra = ""): string {
  if (!src) return "";
  return `<img class="${className}" src="${src}" alt="" ${extra}/>`;
}

export type DomRozhdestvaTicketFields = {
  date: string;
  dateLong: string;
  time: string;
  price: string;
  orderId: string;
  type: string;
  entryTime: string;
  eventTime: string;
};

/** Строки, которые меняются от билета к билету. Подложка их не содержит. */
export function domRozhdestvaTicketFields(opts: TicketPdfInput): DomRozhdestvaTicketFields {
  const tz = getExhibitionTimezone();
  const hall = hallEventByKind(opts.slotKind);
  const eventTime = sanitizeForPdfText(timeKeyInTz(opts.startsAt, tz));
  return {
    date: formatDateDot(opts.startsAt, tz),
    dateLong: sanitizeForPdfText(formatWallDateLongRu(opts.startsAt, tz).replace(/\s*г\.?\s*$/u, "")),
    time: eventTime,
    price: formatPrice(opts.amountCents, opts.currency),
    orderId: sanitizeForPdfText(opts.orderId),
    type: sanitizeForPdfText(opts.ticketTierLabel ?? ""),
    entryTime: sanitizeForPdfText(hall?.entryTime ?? eventTime),
    eventTime,
  };
}

/** Каталог `assets/tickets/dom-rozhdestva`, откуда читается макет. */
export function domRozhdestvaAssetDirectory(): string | null {
  const background =
    resolveFirstExisting([...ASSET_DIR, "background.jpg"]) ??
    resolveFirstExisting([...ASSET_DIR, "background.png"]);
  return background ? dirname(background) : null;
}

export function readDomRozhdestvaFont(weight: 400 | 700): Buffer {
  const fileName = weight === 700 ? "CyGrotesk-GrandBold.otf" : "CyGrotesk-GrandRegular.otf";
  const path = resolveFirstExisting([...FONT_DIR, fileName]);
  if (!path) throw new Error(`Нет шрифта ${fileName}`);
  return readFileSync(path);
}

export async function buildDomRozhdestvaTicketHtml(
  opts: TicketPdfInput,
  mode: "full" | "shell" = "full",
): Promise<string> {
  const shell = mode === "shell";
  const hall = hallEventByKind(opts.slotKind);
  const isConcert = hall != null;
  const isGatsby = isGatsbySlotKind(opts.slotKind);
  const fields = shell
    ? { date: "", dateLong: "", time: "", price: "", orderId: "", type: "", entryTime: "", eventTime: "" }
    : domRozhdestvaTicketFields(opts);
  const {
    date: dateStr,
    dateLong,
    time: timeStr,
    price: priceStr,
    orderId,
    type: typeStr,
    entryTime,
    eventTime,
  } = fields;

  const qrDataUrl = shell
    ? ""
    : await QRCode.toDataURL(opts.qrUrl, {
        type: "image/png",
        margin: 1,
        width: 400,
        errorCorrectionLevel: "M",
        color: { dark: "#000000", light: "#ffffff" },
      });

  const background = assetDataUrl("background.jpg") ?? assetDataUrl("background.png");
  const logo = assetDataUrl("logo.png");
  const train = isConcert || isGatsby ? null : assetDataUrl("train.png");
  const drum = isConcert || isGatsby ? null : assetDataUrl("drum.png");
  const nutcracker = isConcert || isGatsby ? null : assetDataUrl("nutcracker.png");
  const violin = isConcert ? assetDataUrl("violin.png") : null;
  const dei = assetDataUrl("dei-logo.png");
  const razman = assetDataUrl("razman-logo.png");
  const dividers = isGatsby
    ? null
    : assetDataUrl(isConcert ? "meta-dividers-symphony.svg" : "meta-dividers.svg");
  const faces = cyGroteskFaces();
  const legalBlock =
    isConcert || isGatsby ? SYMPHONY_DOM_ROZHDESTVA_TICKET_LEGAL_BLOCK : DOM_ROZHDESTVA_TICKET_LEGAL_BLOCK;
  const titleHtml = isGatsby
    ? `<svg class="gatsby-title-svg" width="655" height="102" viewBox="0 0 655 102" aria-hidden="true">
      <defs>
        <linearGradient id="gatsbyGold" x1="20%" y1="0%" x2="80%" y2="100%">
          <stop offset="0.27" stop-color="#ffe89d"/>
          <stop offset="0.71" stop-color="#f6be63"/>
        </linearGradient>
      </defs>
      <text x="327.5" y="42" text-anchor="middle" fill="url(#gatsbyGold)" font-family="Cy Grotesk Grand, sans-serif" font-weight="700" font-size="44">НОЧЬ В СТИЛЕ</text>
      <text x="327.5" y="92" text-anchor="middle" fill="url(#gatsbyGold)" font-family="Cy Grotesk Grand, sans-serif" font-weight="700" font-size="44">ГЭТСБИ</text>
    </svg>`
    : isConcert
      ? concertTitleHtml(hall.title)
      : "Интерактивное пространство<br/>«Дом Рождества»";
  const ageLabel = isGatsby
    ? "18+"
    : isConcert
      ? sanitizeForPdfText(hall.ageRating ?? "6+")
      : "0+";
  const primerExtra = isConcert
    ? "Симфонический оркестр вход выставку начало мероприятия"
    : isGatsby
      ? "иммерсивная вечеринка НОЧЬ В СТИЛЕ ГЭТСБИ Dress-code Стандарт января"
      : "";

  if (!background || !logo) {
    console.warn("[ticket-pdf] Дом Рождества: нет background или logo в assets/tickets/dom-rozhdestva/");
  }

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <style>
    ${faces}
    * { box-sizing: border-box; }
    input, select, textarea, button { display: none !important; }
    @page { size: 797px 1123px; margin: 0; }
    html, body {
      margin: 0;
      padding: 0;
      width: 797px;
      height: 1123px;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    body {
      background: #062c20;
      color: #ffffff;
      font-family: "Cy Grotesk Grand", system-ui, sans-serif;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }
    .sheet {
      position: relative;
      width: 797px;
      height: 1123px;
      overflow: hidden;
      background: #062c20;
    }
    .bg {
      position: absolute;
      left: 0;
      top: -3px;
      width: 797px;
      height: 1129px;
      object-fit: cover;
      pointer-events: none;
    }
    .train {
      position: absolute;
      left: 435.84px;
      top: 411px;
      width: 129.169px;
      height: 120.962px;
      object-fit: cover;
      pointer-events: none;
    }
    .logo {
      position: absolute;
      left: 287.4px;
      top: 16.64px;
      width: 223.771px;
      height: 129.891px;
      object-fit: cover;
      object-position: center top;
      pointer-events: none;
    }
    .by-line {
      position: absolute;
      left: 404.53px;
      top: 161.83px;
      transform: translateX(-50%);
      margin: 0;
      font-weight: 400;
      font-size: 12.04px;
      line-height: 1;
      color: #f4cc88;
      text-transform: uppercase;
      white-space: nowrap;
      text-align: center;
    }
    .title {
      position: absolute;
      left: 50%;
      top: 213px;
      transform: translateX(-50%);
      margin: 0;
      width: 541px;
      height: 71px;
      font-weight: 700;
      font-size: 26px;
      line-height: normal;
      text-align: center;
      color: #ffffff;
      text-shadow: 0px 3.621px 11.134px rgba(0, 0, 0, 0.68);
    }
    .label {
      position: absolute;
      margin: 0;
      font-weight: 400;
      font-size: 16px;
      line-height: normal;
      color: #f4cc88;
    }
    .value {
      position: absolute;
      margin: 0;
      font-weight: 700;
      font-size: 24px;
      line-height: normal;
      color: #ffffff;
    }
    .label-date {
      left: 181.49px;
      top: 329px;
      width: 90.979px;
      height: 29.182px;
      text-align: center;
      transform: translateX(-50%);
    }
    .value-date {
      left: 182px;
      top: 358px;
      width: 186px;
      height: 32px;
      text-align: center;
      transform: translateX(-50%);
    }
    .label-time {
      left: 398.25px;
      top: 329px;
      width: 160.501px;
      height: 29.182px;
      text-align: center;
      transform: translateX(-50%);
    }
    .value-time {
      left: 50%;
      top: 358px;
      text-align: center;
      transform: translateX(-50%);
      white-space: nowrap;
    }
    .label-type {
      left: 609.85px;
      top: 331px;
      width: 195.691px;
      height: 29.182px;
      text-align: center;
      transform: translateX(-50%);
    }
    .value-type {
      left: 610px;
      top: 358px;
      width: 178px;
      height: 27px;
      text-align: center;
      transform: translateX(-50%);
    }
    .meta-dividers {
      position: absolute;
      left: 312px;
      top: 333px;
      width: 175px;
      height: 59px;
      pointer-events: none;
    }
    .meta-dividers img {
      display: block;
      width: 100%;
      height: 100%;
    }
    .label-venue { left: 65px; top: 432px; width: 297.828px; height: 29.182px; }
    .venue-block {
      position: absolute;
      left: 65px;
      top: 456px;
      width: 298px;
      height: 50px;
      margin: 0;
      color: #ffffff;
    }
    .venue-block .street {
      display: block;
      font-weight: 700;
      font-size: 24px;
      line-height: 1.2;
    }
    .venue-block .hint {
      display: block;
      font-weight: 400;
      font-size: 16px;
      line-height: 1.2;
    }
    .label-price { left: 65px; top: 522px; width: 297.828px; height: 29.182px; }
    .value-price { left: 65px; top: 546.4px; width: 278.945px; height: 26.607px; }
    .label-order { left: 65px; top: 587px; width: 297.828px; height: 29.182px; }
    .value-order {
      left: 66px;
      top: 616px;
      width: 405px;
      height: 21px;
      font-weight: 400;
      font-size: 16px;
      line-height: normal;
      overflow-wrap: anywhere;
    }
    .legal {
      position: absolute;
      left: 65px;
      top: 670px;
      width: 667px;
      height: 328px;
      font-weight: 400;
      font-size: 14px;
      line-height: normal;
      text-align: justify;
      color: #ffffff;
    }
    .legal-p {
      margin: 0 0 4px;
    }
    .legal-p--last { margin-bottom: 0; }
    .qr-frame {
      position: absolute;
      left: 540px;
      top: 441px;
      width: 192px;
      height: 192px;
      background: #ffffff;
      border-radius: 18px;
    }
    .qr-frame img {
      position: absolute;
      left: 9.71px;
      top: 9.71px;
      width: 172.584px;
      height: 172.584px;
      object-fit: contain;
      display: block;
    }
    .dei-logo {
      position: absolute;
      left: 64px;
      top: 1024px;
      width: 188.407px;
      height: 34px;
      object-fit: contain;
      pointer-events: none;
    }
    .razman-logo {
      position: absolute;
      left: 556px;
      top: 1024.85px;
      width: 176px;
      height: 26.984px;
      object-fit: contain;
      pointer-events: none;
    }
    .age {
      position: absolute;
      left: 74px;
      top: 73px;
      width: 72px;
      height: 43px;
      margin: 0;
      font-weight: 400;
      font-size: 32px;
      line-height: normal;
      color: rgba(255, 255, 255, 0.6);
    }
    .sheet--concert .label-date { top: 338px; }
    .sheet--concert .value-date { top: 381px; }
    .label-entry {
      left: 50%;
      top: 329px;
      width: 161px;
      height: 44px;
      text-align: center;
      transform: translateX(-50%);
      line-height: 20px;
    }
    .value-entry {
      left: 50%;
      top: 381px;
      text-align: center;
      transform: translateX(-50%);
      white-space: nowrap;
    }
    .label-start {
      left: 610px;
      top: 331px;
      width: 196px;
      height: 42px;
      text-align: center;
      transform: translateX(-50%);
      line-height: 20px;
    }
    .value-start {
      left: 610px;
      top: 381px;
      width: 178px;
      height: 27px;
      text-align: center;
      transform: translateX(-50%);
    }
    .sheet--concert .meta-dividers {
      top: 329px;
      width: 175px;
      height: 85px;
    }
    .sheet--concert .label-seat {
      left: 65px;
      top: 444px;
      width: 310px;
      height: 24px;
    }
    .sheet--concert .value-seat {
      left: 65px;
      top: 469px;
      width: 375px;
      font-size: 19px;
      line-height: 1.2;
      white-space: nowrap;
    }
    .sheet--concert .label-venue { top: 510px; }
    .sheet--concert .venue-block { top: 534px; }
    .sheet--concert .label-price { top: 596px; }
    .sheet--concert .value-price {
      top: 620px;
      width: 338px;
      height: 27px;
    }
    .sheet--concert .label-order { top: 660px; }
    .sheet--concert .value-order { top: 688px; }
    .sheet--concert .legal {
      top: 742px;
      height: 255px;
    }
    .sheet--concert .legal-p { margin: 0 0 6px; }
    .sheet--concert .title {
      text-shadow: 0px 3.621px 11.134px #00000059;
    }
    .sheet--concert .qr-frame {
      top: 491px;
      z-index: 2;
    }
    .sheet--gatsby .title-eyebrow {
      position: absolute;
      left: 50%;
      top: 211px;
      transform: translateX(-50%);
      margin: 0;
      width: 541px;
      font-weight: 700;
      font-size: 23px;
      line-height: 1.2;
      text-align: center;
      color: #ffffff;
      text-shadow: 0px 3.621px 11.134px rgba(0, 0, 0, 0.68);
    }
    .gatsby-title-svg {
      position: absolute;
      left: 50%;
      top: 236px;
      transform: translateX(-50%);
      display: block;
      overflow: visible;
    }
    .when-pill {
      position: absolute;
      left: 50%;
      top: 379px;
      transform: translateX(-50%);
      width: 575px;
      height: 53px;
      border: 1px solid #ffe491;
      border-radius: 11px;
      box-shadow: 0 4px 4px #00000040;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 16px;
      color: #ffe491;
      font-weight: 700;
      font-size: 31px;
      line-height: 1;
      text-shadow: 0 2px 4px #00000040;
    }
    .when-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: #ffe491;
      flex: none;
    }
    .gatsby-type {
      position: absolute;
      left: 50%;
      top: 442px;
      transform: translateX(-50%);
      margin: 0;
      width: 575px;
      text-align: center;
      font-weight: 700;
      font-size: 22px;
      line-height: 1.2;
      color: #ffffff;
    }
    .sheet--gatsby .label-venue { top: 482px; }
    .sheet--gatsby .venue-block { top: 506px; }
    .sheet--gatsby .label-price { top: 572px; }
    .sheet--gatsby .value-price {
      top: 596px;
      width: 338px;
      height: 27px;
    }
    .sheet--gatsby .label-order { top: 637px; }
    .sheet--gatsby .value-order { top: 666px; }
    .sheet--gatsby .legal {
      top: 742px;
      height: 255px;
    }
    .sheet--gatsby .legal-p { margin: 0 0 6px; }
    .sheet--gatsby .qr-frame {
      top: 491px;
      z-index: 2;
    }
    .sheet--gatsby .age { left: 71px; }
    .violin-wrap {
      position: absolute;
      left: 358.87px;
      top: 422.41px;
      width: 240.267px;
      height: 310.182px;
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;
      z-index: 1;
    }
    .violin-spin {
      flex: none;
      width: 228px;
      height: 301px;
      transform: rotate(177.63deg) scaleY(-1);
    }
    .violin-img {
      display: block;
      width: 228px;
      height: 301px;
      object-fit: cover;
      mix-blend-mode: lighten;
    }
    .drum {
      position: absolute;
      left: 443px;
      top: 554px;
      width: 58px;
      height: 56px;
      object-fit: cover;
      pointer-events: none;
    }
    .nutcracker {
      position: absolute;
      left: 355px;
      top: 441px;
      width: 86px;
      height: 141px;
      object-fit: cover;
      pointer-events: none;
    }
    .pdf-font-primer {
      position: absolute;
      left: -10000px;
      top: 0;
      width: 1px;
      height: 1px;
      overflow: hidden;
      white-space: nowrap;
      font-family: "Cy Grotesk Grand", system-ui, sans-serif;
      pointer-events: none;
      visibility: hidden;
    }
    .pdf-font-primer .w400 { font-weight: 400; }
    .pdf-font-primer .w700 { font-weight: 700; }
  </style>
</head>
<body>
  <div class="pdf-font-primer" aria-hidden="true">
    <span class="w400">АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя 0123456789 BYN</span>
    <span class="w700">Интерактивное пространство Дом Рождества Машерова Взрослый Единый ${primerExtra}</span>
  </div>
  <div class="sheet${isConcert ? " sheet--concert" : isGatsby ? " sheet--gatsby" : ""}">
    ${img(background, "bg")}
    ${img(train, "train")}
    ${
      violin
        ? `<div class="violin-wrap"><div class="violin-spin"><img class="violin-img" src="${violin}" alt=""/></div></div>`
        : ""
    }
    ${img(logo, "logo")}
    <p class="by-line">BY RAZMAN PRODUCTION</p>
    ${isGatsby ? `<p class="title-eyebrow">иммерсивная вечеринка</p>` : ""}
    ${isGatsby ? titleHtml : `<p class="title">${titleHtml}</p>`}
    ${
      isGatsby
        ? `<div class="when-pill"><span>${escapeHtml(dateLong)}</span><span class="when-dot"></span><span>${escapeHtml(eventTime)}</span></div>
    ${typeStr ? `<p class="gatsby-type">${escapeHtml(typeStr)}</p>` : ""}`
        : isConcert
        ? `<p class="label label-date">дата</p>
    <p class="value value-date">${escapeHtml(dateStr)}</p>
    <p class="label label-entry">вход<br/>на выставку</p>
    <p class="value value-entry">${escapeHtml(entryTime)}</p>
    <p class="label label-start">начало<br/>мероприятия</p>
    <p class="value value-start">${escapeHtml(eventTime)}</p>`
        : `<p class="label label-date">дата</p>
    <p class="value value-date">${escapeHtml(dateStr)}</p>
    <p class="label label-time">время</p>
    <p class="value value-time">${escapeHtml(timeStr)}</p>
    <p class="label label-type">тип билета</p>
    <p class="value value-type">${escapeHtml(typeStr)}</p>`
    }
    ${dividers ? `<div class="meta-dividers">${img(dividers, "")}</div>` : ""}
    ${
      isConcert && typeStr
        ? `<p class="label label-seat">посадочное место</p>
    <p class="value value-seat">${escapeHtml(typeStr)}</p>`
        : ""
    }
    <p class="label label-venue">место проведения</p>
    <p class="venue-block"><span class="street">Машерова 15/1,</span><span class="hint">вход со двора</span></p>
    <p class="label label-price">стоимость билета</p>
    <p class="value value-price">${escapeHtml(priceStr)}</p>
    <p class="label label-order">номер заказа</p>
    <p class="value value-order">${escapeHtml(orderId)}</p>
    <div class="legal">${legalHtml(legalBlock)}</div>
    <div class="qr-frame">${qrDataUrl ? `<img src="${qrDataUrl}" alt="" />` : ""}</div>
    ${img(dei, "dei-logo")}
    ${img(razman, "razman-logo")}
    <p class="age">${escapeHtml(ageLabel)}</p>
    ${img(drum, "drum")}
    ${img(nutcracker, "nutcracker")}
  </div>
</body>
</html>`;
}

/** Статичная подложка: фон, подписи и юридический блок, без даты, цены, номера и QR. */
export function buildDomRozhdestvaShellHtml(): Promise<string> {
  return buildDomRozhdestvaTicketHtml(
    {
      title: "",
      startsAt: new Date(0),
      amountCents: 0,
      currency: "BYN",
      orderId: "",
      qrUrl: "",
      slotKind: DOM_ROZHDESTVA_SLOT_KIND,
    },
    "shell",
  );
}
