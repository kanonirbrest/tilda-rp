const TELEGRAM_TIMEOUT_MS = 15_000;

/** Отправляет текст от имени бота. Токен не должен попадать в тексты ошибок и логи. */
export async function sendTelegramMessage(params: {
  token: string;
  chatId: string;
  text: string;
}): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`https://api.telegram.org/bot${params.token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: params.chatId, text: params.text }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    const reason = err instanceof Error ? err.name : "unknown";
    throw new Error(`Telegram: сеть недоступна (${reason})`);
  }

  const body = (await res.json().catch(() => null)) as {
    ok?: boolean;
    description?: string;
  } | null;
  if (!res.ok || !body?.ok) {
    throw new Error(`Telegram: ${res.status} ${body?.description ?? "неизвестная ошибка"}`);
  }
}
