import type { NextConfig } from "next";
import { buildDevApiProxyRewrites } from "./src/lib/production-app-base";

/**
 * HMR (webpack-hmr / turbopack) по IP в LAN: иначе Next блокирует WebSocket как cross-origin.
 * Берём хост из APP_BASE_URL или из ALLOWED_DEV_ORIGINS (через запятую).
 */
function allowedDevOriginsFromEnv(): string[] {
  const manual = process.env.ALLOWED_DEV_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  if (manual.length) return manual;
  const base = process.env.APP_BASE_URL;
  if (!base) return [];
  try {
    const { hostname } = new URL(base);
    if (hostname && hostname !== "localhost" && hostname !== "127.0.0.1") {
      return [hostname];
    }
  } catch {
    /* ignore */
  }
  return [];
}

const nextConfig: NextConfig = {
  output: "standalone",
  /** fontkit — UMD, в бандле сервера ломается. Оставляем пакет как есть в node_modules. */
  serverExternalPackages: ["@pdf-lib/fontkit", "pdf-lib"],
  /** Иначе Turbopack берёт родительский lockfile и не находит CSS-зависимости. */
  turbopack: {
    root: process.cwd(),
  },
  allowedDevOrigins: allowedDevOriginsFromEnv(),
  /** В `next dev` не показывать меню в углу (Route / Bundler / Preferences). На прод не влияет. */
  devIndicators: false,
  /** С Тильды и старых ссылок часто ведут на `/tickets`, а приложение — `/buy-tickets`. */
  async redirects() {
    /**
     * Переезд: на Render задаём REDIRECT_TO_BASE_URL (например https://tickets.domrp.by).
     * Все пути кроме корня уходят на новый домен с сохранением пути и query (QR, PDF, вход персонала).
     * Корень `/` не редиректим: по нему Render проверяет здоровье сервиса.
     * Вебхук bePaid (`/api/webhooks/bepaid`) не редиректим: платёжный сервис не следует за 308,
     * а оплаты по заказам, созданным на Render до переезда, должны доходить до Render.
     * На hoster.by переменную не задаём — редиректа нет.
     */
    const moveTo = process.env.REDIRECT_TO_BASE_URL?.trim().replace(/\/$/, "");
    if (moveTo) {
      return [
        {
          source: "/:path((?!api/webhooks(?:/|$)).+)",
          destination: `${moveTo}/:path`,
          permanent: true,
        },
      ];
    }
    return [
      { source: "/tickets", destination: "/buy-tickets", permanent: true },
      { source: "/summer-v2", destination: "/buy-tickets-smr", permanent: true },
      { source: "/summer-v2/:path*", destination: "/buy-tickets-smr/:path*", permanent: true },
      { source: "/gardens", destination: "/sady-snovideniy", permanent: true },
      { source: "/sady", destination: "/sady-snovideniy", permanent: true },
      { source: "/sady-19-07", destination: "/sady-snovideniy-19-07", permanent: true },
      { source: "/sady-19-07-1700", destination: "/sady-snovideniy-19-07", permanent: true },
      { source: "/sady-19-07-2030", destination: "/sady-snovideniy-19-07-2030", permanent: true },
      { source: "/sady-20-07", destination: "/sady-snovideniy-20-07", permanent: true },
      { source: "/sady-21-07", destination: "/sady-snovideniy-20-07", permanent: true },
      { source: "/sady-snovideniy-21-07", destination: "/sady-snovideniy-20-07", permanent: true },
      { source: "/sady-17-08", destination: "/sady-snovideniy-17-08", permanent: true },
      { source: "/sady-18-08", destination: "/sady-snovideniy-18-08", permanent: true },
    ];
  },
  /**
   * Билеты — полный HTML Тильды из `public/` без iframe (высота = документ).
   * beforeFiles: раньше матчинга App Router, иначе сработал бы пустой сегмент.
   */
  async rewrites() {
    return {
      beforeFiles: [
        ...buildDevApiProxyRewrites(),
        { source: "/buy-tickets", destination: "/buy-tickets/calendar.html" },
        { source: "/buy-tickets/select", destination: "/buy-tickets/slot.html" },
        { source: "/buy-tickets-summer", destination: "/buy-tickets-summer/calendar.html" },
        {
          source: "/buy-tickets-summer/select",
          destination: "/buy-tickets-summer/slot.html",
        },
      ],
    };
  },
};

export default nextConfig;
