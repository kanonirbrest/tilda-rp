import { chromium, type Browser, type Page } from "playwright";

/** Ограничивает число одновременных `page.pdf()` в одном Chromium — без этого пики нагрузки на дешёлых инстансах. */
class PdfRenderSemaphore {
  private available: number;
  private readonly waiters: Array<() => void> = [];

  constructor(maxConcurrent: number) {
    this.available = Math.max(1, maxConcurrent);
  }

  async acquire(): Promise<void> {
    if (this.available > 0) {
      this.available--;
      return;
    }
    await new Promise<void>((resolve) => {
      this.waiters.push(resolve);
    });
  }

  release(): void {
    const next = this.waiters.shift();
    if (next) {
      next();
    } else {
      this.available++;
    }
  }
}

function resolvePlaywrightMaxConcurrent(): number {
  const raw = process.env.TICKET_PDF_MAX_CONCURRENT?.trim();
  const fallback = 5;
  const n = raw ? Number.parseInt(raw, 10) : fallback;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(32, Math.max(1, Math.floor(n)));
}

const pdfRenderSemaphore = new PdfRenderSemaphore(resolvePlaywrightMaxConcurrent());

function resolveIdleCloseMs(): number {
  const raw = process.env.TICKET_PDF_IDLE_CLOSE_MS?.trim();
  const fallback = 60_000;
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.floor(n));
}

const BROWSER_IDLE_CLOSE_MS = resolveIdleCloseMs();

/** Сколько держать прогретый Chromium после `warmupChromium()` (чекаут → оплата на bePaid). */
function resolveWarmTtlMs(): number {
  const raw = process.env.TICKET_PDF_WARM_TTL_MS?.trim();
  const fallback = 10 * 60_000;
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.floor(n));
}

const BROWSER_WARM_TTL_MS = resolveWarmTtlMs();
let warmUntil = 0;

let browserSingleton: Browser | null = null;
let browserLaunchPromise: Promise<Browser> | null = null;
let activeRenders = 0;
let idleCloseTimer: ReturnType<typeof setTimeout> | null = null;

function clearIdleCloseTimer(): void {
  if (idleCloseTimer) {
    clearTimeout(idleCloseTimer);
    idleCloseTimer = null;
  }
}

function scheduleIdleClose(): void {
  clearIdleCloseTimer();
  if (activeRenders > 0 || !browserSingleton) {
    return;
  }
  const delay = Math.max(BROWSER_IDLE_CLOSE_MS, warmUntil - Date.now());
  if (delay <= 0) {
    return;
  }
  idleCloseTimer = setTimeout(() => {
    idleCloseTimer = null;
    if (activeRenders > 0) return;
    const b = browserSingleton;
    if (!b) return;
    browserSingleton = null;
    void b.close().catch(() => {});
  }, delay);
  idleCloseTimer.unref?.();
}

/**
 * Прогрев Chromium заранее (например, при создании заказа на чекауте), чтобы первый PDF
 * после оплаты не ждал холодного запуска. Браузер закроется через `TICKET_PDF_WARM_TTL_MS`
 * (по умолчанию 10 минут), если за это время не понадобился.
 */
export async function warmupChromium(): Promise<void> {
  if (process.env.TICKET_PDF_RENDERER?.trim().toLowerCase() === "prince") return;
  warmUntil = Date.now() + BROWSER_WARM_TTL_MS;
  await getBrowser();
  scheduleIdleClose();
}

async function getBrowser(): Promise<Browser> {
  clearIdleCloseTimer();
  if (browserSingleton && !browserSingleton.isConnected()) {
    browserSingleton = null;
  }
  if (browserSingleton) {
    return browserSingleton;
  }
  if (browserLaunchPromise) {
    return browserLaunchPromise;
  }
  browserLaunchPromise = chromium
    .launch({
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--font-render-hinting=none",
      ],
    })
    .then((b) => {
      browserSingleton = b;
      return b;
    })
    .catch((e) => {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(
        `PDF (Playwright): Chromium не запущен (${msg}). ` +
          `В Docker образе нужны браузеры и PLAYWRIGHT_BROWSERS_PATH (см. Dockerfile). ` +
          `Локально: npx playwright install chromium. Либо TICKET_PDF_RENDERER=prince и Prince в PATH.`,
        { cause: e },
      );
    })
    .finally(() => {
      browserLaunchPromise = null;
    });
  return browserLaunchPromise;
}

const SETCONTENT_TIMEOUT_MS = Number(process.env.TICKET_PDF_SETCONTENT_TIMEOUT_MS ?? "45000");

/**
 * Дождаться веб-шрифта билета перед `page.pdf()`, иначе часть текста уходит в системный fallback.
 * Достаточно для variable Cy Grotesk Grand (woff2 в data URL в `@font-face`).
 */
async function waitForTicketFonts(page: Page): Promise<void> {
  const fontOk = await page.evaluate(async () => {
    await document.fonts.ready;
    const fam = '"Cy Grotesk Grand"';
    const sizes = ["12px", "13px", "14px", "14.5px", "16px", "17px", "24px", "26px", "32px"];
    const weights = [200, 300, 400, 500, 600, 700];
    const specs: string[] = [];
    for (const w of weights) {
      for (const s of sizes) {
        specs.push(`${w} ${s}`);
      }
    }
    try {
      await Promise.all(specs.map((d) => document.fonts.load(`${d} ${fam}`)));
    } catch {
      /* нет @font-face */
    }
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => resolve());
      });
    });
    return (
      document.fonts.check(`400 16px ${fam}`) ||
      document.fonts.check(`600 26px ${fam}`)
    ) && (
      document.fonts.check(`700 24px ${fam}`) ||
      document.fonts.check(`500 13px ${fam}`)
    );
  });
  if (!fontOk) {
    console.warn(
      "[ticket-pdf] Cy Grotesk Grand не проходит fonts.check после load — PDF может отрисоваться системным шрифтом. Проверьте наличие woff2 и лог «не встроен» при сборке HTML.",
    );
  }
}

/** Одна страница Chromium. После простоя (`TICKET_PDF_IDLE_CLOSE_MS`, по умолчанию 60 с) браузер закрывается. */
export async function withChromiumPage<T>(
  fn: (page: Page) => Promise<T>,
  viewport: { width: number; height: number } = { width: 797, height: 1123 },
): Promise<T> {
  await pdfRenderSemaphore.acquire();
  activeRenders++;
  clearIdleCloseTimer();
  try {
    const browser = await getBrowser();
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    try {
      return await fn(page);
    } finally {
      await page.close().catch(() => {});
    }
  } finally {
    activeRenders--;
    scheduleIdleClose();
    pdfRenderSemaphore.release();
  }
}

/** HTML-документ → PDF A4 (печать как в браузере: потоковая вёрстка без координат). */
export async function renderHtmlToPdfBuffer(html: string): Promise<Uint8Array> {
  await pdfRenderSemaphore.acquire();
  activeRenders++;
  clearIdleCloseTimer();
  try {
    const browser = await getBrowser();
    const page = await browser.newPage();
    try {
      /* Сначала screen: часть движков лучше декодирует @font-face; перед печатью переключим print. */
      await page.emulateMedia({ media: "screen" });
      // Билет — только inline/data URL, без сети; `networkidle` на проде может не наступить или висеть до таймаута.
      await page.setContent(html, {
        waitUntil: "load",
        timeout: SETCONTENT_TIMEOUT_MS,
      });
      await waitForTicketFonts(page);
      await page.emulateMedia({ media: "print" });
      const buf = await page.pdf({
        format: "A4",
        printBackground: true,
        preferCSSPageSize: true,
        margin: { top: "0", right: "0", bottom: "0", left: "0" },
      });
      return new Uint8Array(buf);
    } finally {
      await page.close().catch(() => {});
    }
  } finally {
    activeRenders--;
    scheduleIdleClose();
    pdfRenderSemaphore.release();
  }
}
