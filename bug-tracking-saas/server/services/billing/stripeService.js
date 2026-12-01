/**
 * Minimal Stripe client (REST, form-encoded) for subscriptions billed per seat.
 *
 * Env:
 *   STRIPE_SECRET_KEY                      sk_test_… / sk_live_…
 *   STRIPE_WEBHOOK_SECRET                  whsec_… (endpoint: POST /api/v1/billing/webhook)
 *   STRIPE_PRICE_TEAM / _BUSINESS / _ENTERPRISE   recurring per-seat Price IDs (price_…)
 *   STRIPE_API_URL                         override for tests
 */
const crypto = require('crypto');

const API = () => (process.env.STRIPE_API_URL || 'https://api.stripe.com').replace(/\/$/, '');
const PRICE_ENV = { team: 'STRIPE_PRICE_TEAM', business: 'STRIPE_PRICE_BUSINESS', enterprise: 'STRIPE_PRICE_ENTERPRISE' };

const isConfigured = () => Boolean(process.env.STRIPE_SECRET_KEY);
const priceFor = (planId) => (PRICE_ENV[planId] ? process.env[PRICE_ENV[planId]] || null : null);
const planForPrice = (priceId) => Object.keys(PRICE_ENV).find((p) => priceFor(p) && priceFor(p) === priceId) || null;

/** Encode nested params the way Stripe expects: a[b][0][c]=v */
const encode = (obj, prefix, out = []) => {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object' && !(v instanceof Date)) encode(v, key, out);
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out.join('&');
};

class StripeError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

const stripe = async (method, path, params, { idempotencyKey } = {}) => {
  if (!isConfigured()) throw new StripeError('Stripe is not configured (STRIPE_SECRET_KEY)', 503, 'PAYMENT_NOT_CONFIGURED');
  const isGet = method === 'GET';
  const qs = params && isGet ? `?${encode(params)}` : '';
  const res = await fetch(`${API()}/v1${path}${qs}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, 'Stripe-Version': '2024-06-20',
      ...(isGet ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' }),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: !isGet && params ? encode(params) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new StripeError(data?.error?.message || `Stripe API error (HTTP ${res.status})`, res.status, data?.error?.code || 'STRIPE_ERROR');
  return data;
};

/**
 * Verify a Stripe-Signature header (t=…,v1=…) against the raw body. Rejects stale timestamps.
 * @returns {object} parsed event
 */
const constructEvent = (raw, header, secret = process.env.STRIPE_WEBHOOK_SECRET, toleranceSec = 300) => {
  if (!secret) throw new StripeError('STRIPE_WEBHOOK_SECRET is not set', 503, 'WEBHOOK_NOT_CONFIGURED');
  const parts = Object.fromEntries(String(header || '').split(',').map((p) => p.split('=')).filter((p) => p.length === 2).map(([k, v]) => [k.trim(), v]));
  const sigs = String(header || '').split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  const t = Number(parts.t);
  if (!t || !sigs.length) throw new StripeError('Missing Stripe signature', 400, 'INVALID_SIGNATURE');
  if (Math.abs(Date.now() / 1000 - t) > toleranceSec) throw new StripeError('Stripe signature timestamp outside tolerance', 400, 'INVALID_SIGNATURE');
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
  const ok = sigs.some((s) => s.length === expected.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected)));
  if (!ok) throw new StripeError('Stripe signature verification failed', 400, 'INVALID_SIGNATURE');
  return JSON.parse(raw);
};

/** Test helper / Stripe CLI equivalent: build a valid signature header. */
const signPayload = (raw, secret, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;

module.exports = { stripe, isConfigured, priceFor, planForPrice, constructEvent, signPayload, encode, StripeError, PRICE_ENV };
