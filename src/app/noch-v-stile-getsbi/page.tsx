"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { PaymentRetryNotice } from "@/components/payment-retry-notice";
import { PhoneCountryField } from "@/components/phone-country-field";
import { PolicyConsentField } from "@/components/policy-consent-field";
import { isPhoneComplete, toE164Phone } from "@/lib/phone-countries";
import { DEI_POLICY_CONSENT_ERROR } from "@/lib/policy-consent";
import { normalizePromoCode } from "@/lib/promo-code";
import {
  GATSBY_DRESS_CODE_HINT,
  GATSBY_EVENT,
  GATSBY_STANDARD_HINT,
} from "@/lib/gatsby/event";
import { formatDateKeyRu } from "@/lib/exhibition-time";
import { slotFromLocation } from "@/lib/storefront-return";

type CalendarResponse = {
  timezone: string;
  kind: string;
  days: Record<string, { bookable: boolean; hover: string }>;
  error?: string;
  hint?: string;
};

type DaySlotsResponse = {
  timezone: string;
  kind: string;
  date: string;
  times: string[];
  sessionLabels?: Record<string, string>;
  error?: string;
  hint?: string;
};

type QuoteResponse = {
  formattedTotal?: string;
  totalCents?: number;
  currency?: string;
  promo?: {
    applied?: boolean;
    hint?: string;
    error?: string;
    discountCents?: number;
    amountCents?: number;
    formattedAmount?: string;
  };
  error?: string;
  hint?: string;
};

const MAX_TICKETS = 30;

function formatDateShortRu(dateKey: string): string {
  const parts = dateKey.split("-").map((x) => Number(x));
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (!y || !m || !d) return dateKey;
  return new Date(y, m - 1, d).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
}

function formatMoneyCents(cents: number, currency: string): string {
  const amount = cents / 100;
  try {
    return new Intl.NumberFormat("ru-RU", {
      style: "currency",
      currency: currency.length === 3 ? currency : "BYN",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

function ticketsWord(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return "билетов";
  if (mod10 === 1) return "билет";
  if (mod10 >= 2 && mod10 <= 4) return "билета";
  return "билетов";
}

export default function GatsbyNightPage() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [sessionTimeLabel, setSessionTimeLabel] = useState("");
  const [dressCodeQty, setDressCodeQty] = useState(0);
  const [standardQty, setStandardQty] = useState(0);
  const [quoteTotalLabel, setQuoteTotalLabel] = useState("—");
  const [quoteTotalCents, setQuoteTotalCents] = useState<number | null>(null);
  const [quotePending, setQuotePending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [promoInput, setPromoInput] = useState("");
  const [promoForQuote, setPromoForQuote] = useState("");
  const [promoConfirmed, setPromoConfirmed] = useState("");
  const [promoHint, setPromoHint] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phoneLocal, setPhoneLocal] = useState("");
  const [phoneCountryIso, setPhoneCountryIso] = useState("by");
  const [formError, setFormError] = useState("");
  const [policyConsent, setPolicyConsent] = useState(false);

  const totalQty = dressCodeQty + standardQty;
  const dressCodePrice = formatMoneyCents(GATSBY_EVENT.dressCodeCents, "BYN");
  const standardPrice = formatMoneyCents(GATSBY_EVENT.standardCents, "BYN");

  useEffect(() => {
    const requested = slotFromLocation();
    if (requested?.adult) setStandardQty(requested.adult);
    const concession = Number.parseInt(
      new URLSearchParams(window.location.search).get("concession") ?? "",
      10,
    );
    if (Number.isFinite(concession) && concession > 0) {
      setDressCodeQty(Math.min(MAX_TICKETS, concession));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const calRes = await fetch(
          `/api/public/calendar?kind=${encodeURIComponent(GATSBY_EVENT.kind)}`,
        );
        const calJson = (await calRes.json()) as CalendarResponse;
        if (!calRes.ok) throw new Error(calJson.error ? String(calJson.error) : "calendar");

        const availableDays = Object.entries(calJson.days)
          .filter(([, day]) => day.bookable)
          .map(([dk]) => dk)
          .sort((a, b) => a.localeCompare(b));
        const firstDay = availableDays[0];
        const requested = slotFromLocation();
        if (!requested && !firstDay) throw new Error("На это мероприятие нет доступных билетов.");
        const day =
          requested && availableDays.includes(requested.date) ? requested.date
          : requested ? null
          : firstDay;
        if (!day) throw new Error("Этот сеанс недоступен.");

        const daySlotsRes = await fetch(
          `/api/public/day-slots?kind=${encodeURIComponent(GATSBY_EVENT.kind)}&date=${encodeURIComponent(day)}`,
        );
        const daySlotsJson = (await daySlotsRes.json()) as DaySlotsResponse;
        if (!daySlotsRes.ok) throw new Error(daySlotsJson.error ? String(daySlotsJson.error) : "day-slots");
        const times = Array.isArray(daySlotsJson.times) ? daySlotsJson.times : [];
        const t =
          requested?.date === day && times.includes(requested.time) ? requested.time
          : requested ? null
          : times[0];
        if (!t) throw new Error("Это время недоступно.");

        if (!cancelled) {
          setDate(day);
          setTime(t);
          setSessionTimeLabel(daySlotsJson.sessionLabels?.[t] ?? t);
        }
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Не удалось загрузить слоты.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!date || !time) return;
    if (totalQty < 1) {
      setQuotePending(false);
      setQuoteTotalLabel("—");
      setQuoteTotalCents(null);
      return;
    }
    setQuotePending(true);
    const promoQ = promoForQuote.trim();
    const promoSuffix = promoQ ? `&promoCode=${encodeURIComponent(promoQ)}` : "";
    const url =
      `/api/public/order-quote?kind=${encodeURIComponent(GATSBY_EVENT.kind)}` +
      `&date=${encodeURIComponent(date)}&time=${encodeURIComponent(time)}` +
      `&adult=${standardQty}&child=0&concession=${dressCodeQty}` +
      promoSuffix;
    fetch(url)
      .then(async (r) => ({ ok: r.ok, body: (await r.json()) as QuoteResponse }))
      .then(({ ok, body }) => {
        if (cancelled) return;
        setQuotePending(false);
        if (!ok || typeof body.formattedTotal !== "string" || typeof body.totalCents !== "number") {
          setQuoteTotalLabel(body.hint || body.error || "Не удалось посчитать сумму");
          setQuoteTotalCents(null);
          if (body.promo?.hint) setPromoHint(body.promo.hint);
          return;
        }
        setQuoteTotalLabel(body.formattedTotal);
        setQuoteTotalCents(body.totalCents);
        if (body.promo?.applied === false && promoQ) {
          setPromoHint(body.promo.hint || "Промокод не применён");
          setPromoForQuote("");
          setPromoConfirmed("");
        } else if (body.promo?.applied === true) {
          setPromoHint(body.promo.hint || "Промокод применён");
          setPromoConfirmed(promoQ);
          if (typeof body.promo.amountCents === "number") {
            setQuoteTotalCents(body.promo.amountCents);
            if (typeof body.promo.formattedAmount === "string") {
              setQuoteTotalLabel(body.promo.formattedAmount);
            }
          }
        } else if (!promoQ) {
          setPromoConfirmed("");
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQuotePending(false);
          setQuoteTotalLabel("Не удалось посчитать сумму");
          setQuoteTotalCents(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [date, time, standardQty, dressCodeQty, totalQty, promoForQuote]);

  const promoCheckoutBlocked =
    quotePending ||
    (Boolean(promoForQuote.trim()) &&
      normalizePromoCode(promoForQuote) !== normalizePromoCode(promoConfirmed));

  function applyPromo() {
    const code = promoInput.trim();
    if (totalQty > 0) setQuotePending(true);
    if (!code) {
      setPromoForQuote("");
      setPromoConfirmed("");
      setPromoHint("");
      return;
    }
    setPromoForQuote(code);
    setPromoConfirmed("");
    setPromoHint("");
  }

  function onPromoInputChange(value: string) {
    setPromoInput(value);
    const forQuote = promoForQuote.trim();
    if (!forQuote) return;
    if (normalizePromoCode(value) !== normalizePromoCode(forQuote)) {
      if (totalQty > 0) setQuotePending(true);
      setPromoForQuote("");
      setPromoConfirmed("");
      setPromoHint("");
    }
  }

  const summaryLine = useMemo(() => {
    if (totalQty < 1) return null;
    if (quoteTotalLabel.startsWith("Не удалось")) return null;
    if (quotePending || quoteTotalCents == null) {
      return `${totalQty} ${ticketsWord(totalQty)} · ${formatDateKeyRu(date)} · …`;
    }
    return `${totalQty} ${ticketsWord(totalQty)} · ${formatDateKeyRu(date)} · ${quoteTotalLabel}`;
  }, [totalQty, quotePending, quoteTotalCents, quoteTotalLabel, date]);

  function bump(kind: "dress" | "standard", delta: number) {
    if (kind === "dress") {
      setDressCodeQty((q) => {
        const next = q + delta;
        if (next < 0) return 0;
        if (delta > 0 && q + standardQty >= MAX_TICKETS) return q;
        return Math.min(MAX_TICKETS, next);
      });
    } else {
      setStandardQty((q) => {
        const next = q + delta;
        if (next < 0) return 0;
        if (delta > 0 && q + dressCodeQty >= MAX_TICKETS) return q;
        return Math.min(MAX_TICKETS, next);
      });
    }
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!date || !time) {
      setFormError("Слот для покупки пока недоступен.");
      return;
    }
    if (totalQty < 1) {
      setFormError("Выберите хотя бы один билет.");
      return;
    }
    if (promoCheckoutBlocked) {
      setFormError("Дождитесь пересчёта суммы с промокодом.");
      return;
    }
    if (!policyConsent) {
      setFormError(DEI_POLICY_CONSENT_ERROR);
      return;
    }
    if (!isPhoneComplete(phoneCountryIso, phoneLocal)) {
      setFormError("Укажите корректный номер телефона.");
      return;
    }
    setFormError("");
    setBusy(true);
    try {
      const r = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slotKind: GATSBY_EVENT.kind,
          date,
          time,
          adult: standardQty,
          child: 0,
          concession: dressCodeQty,
          name: name.trim(),
          email: email.trim(),
          phone: toE164Phone(phoneCountryIso, phoneLocal),
          ...(promoConfirmed ? { promoCode: promoConfirmed } : {}),
        }),
      });
      const body = (await r.json()) as { redirectUrl?: string; hint?: string; error?: string };
      if (!r.ok || !body.redirectUrl) {
        setFormError(body.hint || body.error || `Ошибка оформления (${r.status})`);
        return;
      }
      window.location.href = body.redirectUrl;
    } catch {
      setFormError("Ошибка сети. Попробуйте ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="nom-page nom-page--gatsby">
      <div className="nom-page__bg" aria-hidden />

      <div className="nom-shell">
        <header className="nom-head">
          <p className="nom-plain-msg nom-plain-msg--muted" style={{ marginBottom: 8 }}>
            иммерсивная вечеринка · 18+
          </p>
          <h1 className="sv2-head__title">Ночь в стиле Гэтсби</h1>
        </header>

        <PaymentRetryNotice className="nom-plain-msg" />

        {loading ? <p className="nom-plain-msg nom-plain-msg--muted">Загрузка…</p> : null}
        {!loading && error ? <p className="nom-plain-msg">{error}</p> : null}

        {!loading && !error && date && time ? (
          <>
            <section className="nom-block nom-block--session" aria-label="Дата и время сеанса">
              <p className="nom-session-date">{formatDateShortRu(date)}</p>
              <p className="nom-session-time">Начало {sessionTimeLabel}</p>
            </section>

            <form
              id="nom-checkout-form"
              className="nom-form-block nom-tilda-form t-form"
              onSubmit={(e) => void onSubmit(e)}
            >
              <section className="nom-block" aria-labelledby="gatsby-tickets-label">
                <p id="gatsby-tickets-label" className="nom-block-label">
                  Выбор билетов
                </p>
                <div className="nom-ticket-row">
                  <div className="nom-ticket-text">
                    <div className="nom-ticket-line">Dress-code Гэтсби {dressCodePrice}</div>
                    <p className="nom-ticket-hint">{GATSBY_DRESS_CODE_HINT}</p>
                  </div>
                  <div className="nom-qty">
                    <button
                      type="button"
                      className="nom-qty-btn"
                      onClick={() => bump("dress", -1)}
                      disabled={dressCodeQty <= 0 || busy}
                      aria-label="Уменьшить количество Dress-code"
                    >
                      −
                    </button>
                    <span className="nom-qty-ring">{dressCodeQty}</span>
                    <button
                      type="button"
                      className="nom-qty-btn"
                      onClick={() => bump("dress", 1)}
                      disabled={dressCodeQty >= MAX_TICKETS || totalQty >= MAX_TICKETS || busy}
                      aria-label="Увеличить количество Dress-code"
                    >
                      +
                    </button>
                  </div>
                </div>
                <div className="nom-ticket-row">
                  <div className="nom-ticket-text">
                    <div className="nom-ticket-line">Стандарт {standardPrice}</div>
                    <p className="nom-ticket-hint">{GATSBY_STANDARD_HINT}</p>
                  </div>
                  <div className="nom-qty">
                    <button
                      type="button"
                      className="nom-qty-btn"
                      onClick={() => bump("standard", -1)}
                      disabled={standardQty <= 0 || busy}
                      aria-label="Уменьшить количество Стандарт"
                    >
                      −
                    </button>
                    <span className="nom-qty-ring">{standardQty}</span>
                    <button
                      type="button"
                      className="nom-qty-btn"
                      onClick={() => bump("standard", 1)}
                      disabled={standardQty >= MAX_TICKETS || totalQty >= MAX_TICKETS || busy}
                      aria-label="Увеличить количество Стандарт"
                    >
                      +
                    </button>
                  </div>
                </div>
              </section>

              <section className="nom-block" aria-label="Промокод">
                <p className="nom-block-label">Промокод</p>
                <div className="sv2-promo-row">
                  <input
                    type="text"
                    className="sv2-promo-input"
                    placeholder="Промокод"
                    maxLength={64}
                    autoComplete="off"
                    value={promoInput}
                    onChange={(e) => onPromoInputChange(e.target.value)}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="sv2-promo-apply"
                    disabled={busy || !promoInput.trim() || totalQty < 1}
                    onClick={applyPromo}
                  >
                    Применить
                  </button>
                </div>
                {promoHint ? <p className="sv2-promo-hint">{promoHint}</p> : null}
              </section>

              {summaryLine ? (
                <p className="nom-summary" aria-busy={quotePending}>
                  <strong>{summaryLine}</strong>
                </p>
              ) : quoteTotalLabel !== "—" ? (
                <p className="nom-summary nom-plain-msg--muted">{quoteTotalLabel}</p>
              ) : null}

              <div className="t-form__inputsbox">
                <div className="t-input-group t-input-group_em">
                  <div className="t-input-block">
                    <input
                      required
                      type="email"
                      name="email"
                      autoComplete="email"
                      aria-label="Почта для отправки билетов"
                      placeholder="Почта для отправки билетов"
                      className="t-input js-tilda-rule"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      disabled={busy}
                    />
                    <div className="t-input-error" aria-hidden />
                  </div>
                </div>

                <div className="t-input-group t-input-group_nm">
                  <div className="t-input-block">
                    <input
                      required
                      type="text"
                      name="name"
                      autoComplete="name"
                      aria-label="Имя"
                      placeholder="Имя"
                      className="t-input js-tilda-rule"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      disabled={busy}
                    />
                    <div className="t-input-error" aria-hidden />
                  </div>
                </div>

                <div className="t-input-group t-input-group_ph">
                  <div className="t-input-block" style={{ overflow: "visible" }}>
                    <PhoneCountryField
                      countryIso={phoneCountryIso}
                      localValue={phoneLocal}
                      onCountryChange={setPhoneCountryIso}
                      onLocalChange={setPhoneLocal}
                      disabled={busy}
                    />
                    <div className="t-input-error" aria-hidden />
                  </div>
                </div>
              </div>

              <PolicyConsentField
                checked={policyConsent}
                onChange={(v) => {
                  setPolicyConsent(v);
                  if (v) setFormError("");
                }}
                disabled={busy}
              />

              {formError ? <p className="nom-plain-msg">{formError}</p> : null}

              <button
                type="submit"
                disabled={busy || !policyConsent || totalQty < 1 || promoCheckoutBlocked}
                className="t-submit nom-submit"
              >
                {busy ? "Оформляем…" : "Перейти к оплате"}
              </button>
            </form>
          </>
        ) : null}
      </div>
    </main>
  );
}
