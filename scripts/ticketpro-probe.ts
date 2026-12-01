/**
 * Проба API Ticketpro на реальной учётке. Только чтение: login, get-events-list, get-event-stat.
 * Пароль и session id в вывод не попадают (session id показывается маской).
 *
 * Запуск (переменные в команде, в файлы не записывать):
 *   TICKETPRO_LOGIN=... TICKETPRO_PASSWORD=... npx tsx scripts/ticketpro-probe.ts
 * Необязательно:
 *   TICKETPRO_BASE_URL=https://auth.ticketpro.by/ticket-wp-api/v1
 *   TICKETPRO_EVENT_ID=<id>       — проверить get-event-stat на конкретном мероприятии (ID из Ticketpro)
 *
 * Скрипт перебирает варианты /login (метод, формат тела, имена полей), пока один не даст client_session_id.
 * Найденный вариант затем вписать в loginRequest() в src/lib/ticketpro.ts.
 */

const BASE = (process.env.TICKETPRO_BASE_URL ?? "https://auth.ticketpro.by/ticket-wp-api/v1").replace(/\/+$/, "");
const LOGIN = process.env.TICKETPRO_LOGIN ?? "";
const PASSWORD = process.env.TICKETPRO_PASSWORD ?? "";
const EVENT_ID = process.env.TICKETPRO_EVENT_ID ?? "";

/** Заголовки как у браузерного запроса портала (promoter.ticketpro.by). Шлюз может отсекать запросы без них. */
const BROWSER_HEADERS: Record<string, string> = {
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9,ru;q=0.8",
  Origin: "https://promoter.ticketpro.by",
  Referer: "https://promoter.ticketpro.by/",
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-site",
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36",
  "sec-ch-ua": '"Chromium";v="158", "Not.A/Brand";v="24", "Google Chrome";v="158"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"macOS"',
};

function mask(s: string): string {
  return s.length <= 4 ? "****" : `${s.slice(0, 4)}…(${s.length} симв.)`;
}

/** Показываем только ключи и типы значений, без значений. */
function shape(json: unknown): string {
  if (json === null || typeof json !== "object") return typeof json;
  if (Array.isArray(json)) return `array[${json.length}]`;
  return `{ ${Object.entries(json as Record<string, unknown>)
    .map(([k, v]) => `${k}: ${Array.isArray(v) ? `array[${v.length}]` : v === null ? "null" : typeof v}`)
    .join(", ")} }`;
}

async function call(
  label: string,
  url: string,
  init: RequestInit,
): Promise<{ status: number; json: unknown; ctype: string }> {
  try {
    const res = await fetch(url, {
      ...init,
      headers: { ...BROWSER_HEADERS, ...((init.headers as Record<string, string> | undefined) ?? {}) },
      signal: AbortSignal.timeout(15_000),
      redirect: "manual",
    });
    const ctype = res.headers.get("content-type") ?? "";
    let json: unknown = null;
    const text = await res.text();
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    console.log(`  ${label}: HTTP ${res.status}, ${ctype.split(";")[0] || "no content-type"}, ${shape(json)}`);
    if (json === null && text) {
      // Не JSON: показываем заголовок HTML-страницы или имена XML-тегов. Значения не печатаем.
      const title = text.match(/<title[^>]*>([^<]{0,200})<\/title>/i)?.[1]?.trim();
      const h1 = text.match(/<h1[^>]*>([^<]{0,200})<\/h1>/i)?.[1]?.trim();
      const tags = [...new Set([...text.matchAll(/<([A-Za-z_][\w.-]*)[\s>/]/g)].map((m) => m[1]))].slice(0, 25);
      console.log(
        `    тело не JSON, длина ${text.length}${title ? `, title: "${title}"` : ""}${h1 ? `, h1: "${h1}"` : ""}${
          tags.length ? `, теги: ${tags.join(" ")}` : ""
        }`,
      );
    }
    return { status: res.status, json, ctype };
  } catch (err) {
    // Причина лежит в err.cause (ENOTFOUND, ETIMEDOUT, ECONNREFUSED и т.п.). Пароль сюда не попадает.
    const cause = err instanceof Error ? (err.cause as { code?: string } | undefined)?.code : undefined;
    const name = err instanceof Error ? err.name : "unknown";
    console.log(`  ${label}: ошибка сети — ${name}${cause ? ` (${cause})` : ""}`);
    return { status: 0, json: null, ctype: "" };
  }
}

type LoginOk = { clientId: number; sessionId: string };

/** Статистика из списка событий в одну строку: name_en=value (значения не секретные, это счётчики). */
function statLine(statistic: unknown): string {
  if (!Array.isArray(statistic)) return "нет поля statistic";
  return statistic
    .map((s) => {
      const x = s as { name_en?: string; value?: unknown };
      return `${x.name_en ?? "?"}=${String(x.value)}`;
    })
    .join(", ");
}

let suggestedEventId = "";
/** Ближайшие сеансы, где уже есть продажи или неоплаченный безнал: по ним сверяем get-event-stat. */
let salesEventIds: string[] = [];
let allEventsForStep4: Array<Record<string, unknown>> = [];

function statValue(statistic: unknown, nameEn: string): number {
  if (!Array.isArray(statistic)) return 0;
  const hit = (statistic as Array<{ name_en?: string; value?: unknown }>).find((s) => s.name_en === nameEn);
  return Number(hit?.value ?? 0);
}

async function tryLogin(): Promise<LoginOk | null> {
  console.log("1. Логин: перебор вариантов");
  const loginUrl = `${BASE}/login`;
  const variants: Array<{ name: string; run: () => Promise<{ status: number; json: unknown; ctype: string }> }> = [
    {
      // Рабочий вариант от менеджера Ticketpro: GET на ticket-wp-api/v1 с query login_name / login_password.
      name: "GET ticket-wp-api ?login_name=&login_password= (от менеджера)",
      run: () =>
        call(
          "GET wp-api query (менеджер)",
          `${loginUrl}?${new URLSearchParams({ login_name: LOGIN, login_password: PASSWORD }).toString()}`,
          { method: "GET", headers: { Accept: "*/*" } },
        ),
    },
    {
      // Вариант из присланного curl: другой путь (ticket-wc-api) и другие имена параметров.
      name: "GET ticket-wc-api ?login_name=&login_password= (как в curl)",
      run: () =>
        call(
          "GET wc-api query",
          `https://auth.ticketpro.by/ticket-wc-api/v1/login?${new URLSearchParams({
            login_name: LOGIN,
            login_password: PASSWORD,
          }).toString()}`,
          { method: "GET", headers: { Accept: "*/*" } },
        ),
    },
    {
      name: "POST JSON {login, password}",
      run: () =>
        call("POST JSON login/password", loginUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ login: LOGIN, password: PASSWORD }),
        }),
    },
    {
      name: "POST JSON {Login, Password} (заглавные)",
      run: () =>
        call("POST JSON Login/Password", loginUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ Login: LOGIN, Password: PASSWORD }),
        }),
    },
    {
      name: "POST JSON {login, password}, charset=utf-8",
      run: () =>
        call("POST JSON login/password utf-8", loginUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json; charset=utf-8", Accept: "application/json" },
          body: JSON.stringify({ login: LOGIN, password: PASSWORD }),
        }),
    },
    {
      name: "POST form {login, password}",
      run: () =>
        call("POST form login/password", loginUrl, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
          body: new URLSearchParams({ login: LOGIN, password: PASSWORD }).toString(),
        }),
    },
    {
      name: "POST JSON {username, password}",
      run: () =>
        call("POST JSON username/password", loginUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ username: LOGIN, password: PASSWORD }),
        }),
    },
    {
      name: "POST с параметрами в URL (без тела)",
      run: () =>
        call(
          "POST query login/password",
          `${loginUrl}?${new URLSearchParams({ login: LOGIN, password: PASSWORD }).toString()}`,
          { method: "POST", headers: { Accept: "application/json" } },
        ),
    },
    {
      name: "PUT JSON {login, password}",
      run: () =>
        call("PUT JSON login/password", loginUrl, {
          method: "PUT",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ login: LOGIN, password: PASSWORD }),
        }),
    },
    {
      name: "GET ?login=&password= (пароль в URL, только для пробы)",
      run: () =>
        call(
          "GET query login/password",
          `${loginUrl}?${new URLSearchParams({ login: LOGIN, password: PASSWORD }).toString()}`,
          { method: "GET", headers: { Accept: "application/json" } },
        ),
    },
  ];

  for (const v of variants) {
    const r = await v.run();
    const j = r.json as Record<string, unknown> | null;
    if (r.status >= 200 && r.status < 300 && j && typeof j.client_session_id === "string" && typeof j.client_id === "number") {
      console.log(`  → работает: ${v.name}`);
      return { clientId: j.client_id, sessionId: j.client_session_id };
    }
  }
  console.log("  → ни один вариант не дал client_session_id. Смотрите коды и формы выше.");

  // Диагностика: тот же вход, которым пользуется портал (XML-шлюз). Нужна, чтобы понять,
  // работает ли учётка вообще и на каком API. Сессию из XML-ответа не берём, только формы.
  console.log("\n1b. Диагностика: XML-шлюз портала (как в браузере)");
  const gatewayUrl = `${new URL(BASE).origin}/ticket-wp/xml_online.admin`;
  const xml = `<BS_Request><TerminalId>SSO_Client_Web_Prom</TerminalId><TerminalTime>${new Date()
    .toISOString()
    .replace(/[-:T]/g, "")
    .slice(0, 14)}</TerminalTime><RequestType>Login</RequestType><Subsystem>ClientAuth</Subsystem><Login Type="PWD"><Parameter Id="Login">${LOGIN}</Parameter><Parameter Id="Password">${PASSWORD}</Parameter></Login></BS_Request>`;
  try {
    const res = await fetch(gatewayUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/xml, text/xml, */*" },
      body: new URLSearchParams({ XML: xml }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    const tags = [...new Set([...text.matchAll(/<([A-Za-z_][\w.-]*)[\s>/]/g)].map((m) => m[1]))].slice(0, 25);
    console.log(`  XML-шлюз: HTTP ${res.status}, ${res.headers.get("content-type") ?? "no content-type"}, длина ${text.length}, теги: ${tags.join(" ") || "нет"}`);
    // Структура ответа с замаскированными значениями (только длина), кроме BaseUrl: он не секрет.
    const masked = text.replace(/<(\w+)([^>]*)>([^<]+)<\/\1>/g, (_m, name: string, attrs: string, value: string) =>
      name === "BaseUrl" ? `<${name}${attrs}>${value}</${name}>` : `<${name}${attrs}>…(${value.length})</${name}>`,
    );
    console.log(`  структура ответа (значения скрыты):\n${masked.slice(0, 1500)}`);
    const errCode = text.match(/<(?:Code|ErrorCode|Error)>([^<]{0,80})<\//)?.[1];
    if (errCode) console.log(`  код ошибки из ответа: ${errCode}`);
  } catch (err) {
    console.log(`  XML-шлюз: ошибка сети — ${err instanceof Error ? err.name : "unknown"}`);
  }
  return null;
}

async function main() {
  if (!LOGIN || !PASSWORD) {
    console.log("Нужны TICKETPRO_LOGIN и TICKETPRO_PASSWORD в окружении.");
    process.exit(1);
  }
  console.log(`База: ${BASE}`);

  const session = await tryLogin();
  if (!session) {
    // Жив ли JSON API вообще: заведомо неверная сессия. JSON-ошибка приложения — API работает;
    // HTML от веб-сервера — маршрута на хосте нет или он закрыт.
    console.log("\n1c. Жив ли JSON API: get-event-stat с неверной сессией");
    await call("GET get-event-stat (неверная сессия)", `${BASE}/get-event-stat/0000000000-000000?client_id=1&event_id=1`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    process.exit(2);
  }
  console.log(`  client_id=${session.clientId}, client_session_id=${mask(session.sessionId)}`);

  console.log("\n2. Список мероприятий: get-events-list");
  // Параметры как у менеджера: статистика приходит в самом списке при show_statistic=true.
  // Список пагинируется по 100 записей: min/max. Идём, пока не соберём all_count.
  const allEvents: Array<Record<string, unknown>> = [];
  let allCount = 0;
  for (let from = 1; from <= 10_000; from += 100) {
    const pageQs = new URLSearchParams({
      client_id: String(session.clientId),
      min: String(from),
      max: String(from + 99),
      show_status: "true",
      show_statistic: "true",
    });
    const page = await call(
      `GET get-events-list min=${from}`,
      `${BASE}/get-events-list/${encodeURIComponent(session.sessionId)}?${pageQs.toString()}`,
      { method: "GET", headers: { Accept: "application/json" } },
    );
    const pj = page.json as { all_count?: number; events?: Array<Record<string, unknown>> } | null;
    if (!pj?.events || pj.events.length === 0) break;
    if (from === 1) allCount = pj.all_count ?? 0;
    allEvents.push(...pj.events);
    if (from + 99 >= allCount) break;
  }
  console.log(`  собрано мероприятий: ${allEvents.length} из ${allCount}`);
  allEventsForStep4 = allEvents;
  const evJson = { all_count: allCount, events: allEvents } as {
    all_count?: number;
    events?: Array<Record<string, unknown>>;
  };
  if (evJson?.events) {
    console.log(`  all_count=${evJson.all_count}, в этом ответе events=${evJson.events.length}`);
    // Ищем мероприятие по подстроке в названиях, площадке и категории. По умолчанию «Рождеств».
    const needle = (process.env.TICKETPRO_SEARCH ?? "Рождеств").toLowerCase();
    const matches = evJson.events.filter((e) => JSON.stringify(e).toLowerCase().includes(needle));
    console.log(`  совпадений по «${needle}»: ${matches.length}`);
    for (const e of matches) {
      const names = Array.isArray(e.descriptions)
        ? (e.descriptions as Array<{ lang?: string; name?: string }>).find((d) => d.lang === "ru")?.name
        : undefined;
      console.log(
        `    id=${String(e.id)}, date_time_from=${String(e.date_time_from)}, название=${String(names ?? "—")}, площадка=${String(e.place_name_ru)}`,
      );
    }
    // Ближайшие сеансы (дата не раньше сегодня): по ним смотрим статистику.
    const todayKey = new Date().toISOString().slice(0, 10);
    const upcoming = matches.filter((e) => String(e.date_time_from) >= todayKey);
    suggestedEventId = String(upcoming[0]?.id ?? matches[0]?.id ?? "");
    salesEventIds = upcoming
      .filter((e) => statValue(e.statistic, "booked") > 0 || statValue(e.statistic, "not_payed_cashless") > 0)
      .slice(0, 80)
      .map((e) => String(e.id));
    console.log(`  с продажами или неоплаченным безналом (до 80 для сверки): ${salesEventIds.length}`);
    console.log(`  ближайших сеансов (дата >= ${todayKey}): ${upcoming.length}`);
    for (const e of upcoming.slice(0, 5)) {
      console.log(`    statistic(id=${String(e.id)}, ${String(e.date_time_from)}): ${statLine(e.statistic)}`);
    }
    if (matches.length === 0) {
      console.log("    не найдено в этой странице. Смотрите ?page= или задайте TICKETPRO_SEARCH.");
    }
    if (evJson.all_count && evJson.all_count > evJson.events.length) {
      console.log(
        `  ВНИМАНИЕ: all_count=${evJson.all_count}, а в ответе ${evJson.events.length}. Правила пагинации в доке не описаны, поэтому список может быть неполным.`,
      );
    }
  }

  console.log("\n3. Срок сессии: запрос с заведомо неверной сессией");
  await call("GET get-event-stat с неверной сессией", `${BASE}/get-event-stat/0000000000-000000?client_id=${session.clientId}&event_id=1`, {
    method: "GET",
    headers: { Accept: "application/json" },
  });

  // Сверка двух источников: get-event-stat (док) и statistic из списка.
  // Берём заданный TICKETPRO_EVENT_ID, иначе ближайшие сеансы с продажами (или первый ближайший без продаж).
  const targets = EVENT_ID ? [EVENT_ID] : salesEventIds.length ? salesEventIds : suggestedEventId ? [suggestedEventId] : [];
  if (targets.length) {
    console.log(`\n4. Сверка get-event-stat и statistic из списка (${targets.length} мероприятий)`);
    // Построчно: список (booked, sold, not_payed_cashless) и get-event-stat рядом.
    // В сводке считаем, совпадает ли booked с суммой sold_count + sold_cashless + not_payed_cashless.
    let withCashless = 0;
    let withNotPaidCashless = 0;
    let withBasket = 0;
    let bookedEqSold = 0;
    let bookedEqAll = 0;
    let compared = 0;
    for (const eventId of targets) {
      const st = await call(
        `GET get-event-stat ${eventId}`,
        `${BASE}/get-event-stat/${encodeURIComponent(session.sessionId)}?client_id=${session.clientId}&event_id=${encodeURIComponent(eventId)}`,
        { method: "GET", headers: { Accept: "application/json" } },
      );
      const s = st.json as Record<string, unknown> | null;
      const listEv = allEventsForStep4.find((e) => String(e.id) === eventId);
      if (!s || !listEv) {
        console.log(`  ${eventId}: нет ответа get-event-stat или нет в списке`);
        continue;
      }
      compared++;
      const booked = statValue(listEv.statistic, "booked");
      const listNotPaidCashless = statValue(listEv.statistic, "not_payed_cashless");
      const soldCount = Number(s.sold_count ?? 0);
      const soldCashless = Number(s.sold_cashless_count ?? 0);
      const notPaidCashless = Number(s.not_payed_cashless_count ?? 0);
      const basket = Number(s.in_basket_count ?? 0);
      if (soldCashless > 0) withCashless++;
      if (notPaidCashless > 0) withNotPaidCashless++;
      if (basket > 0) withBasket++;
      if (booked === soldCount) bookedEqSold++;
      if (booked === soldCount + soldCashless + notPaidCashless) bookedEqAll++;
      console.log(
        `  ${eventId} ${String(listEv.date_time_from)}: список booked=${booked}, sold=${statValue(listEv.statistic, "sold")}, not_payed_cashless=${listNotPaidCashless} | get-event-stat sold_count=${soldCount}, sold_cashless=${soldCashless}, not_payed_cashless=${notPaidCashless}, in_basket=${basket}`,
      );
    }
    console.log(`  сводка: сравнено ${compared}; с sold_cashless>0: ${withCashless}; с not_payed_cashless>0: ${withNotPaidCashless}; с in_basket>0: ${withBasket}`);
    console.log(`  booked == sold_count: ${bookedEqSold} из ${compared}; booked == sold_count+sold_cashless+not_payed_cashless: ${bookedEqAll} из ${compared}`);
  } else {
    console.log("\n4. Пропущено: не задан TICKETPRO_EVENT_ID и не найден ближайший сеанс.");
  }
}

main().catch((err) => {
  console.error("Ошибка пробы:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
