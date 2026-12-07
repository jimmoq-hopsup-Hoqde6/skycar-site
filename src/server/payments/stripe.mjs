// Minimal Stripe REST client and webhook verification (#54). Plain fetch, no SDK dependency.
// Never logs keys, card data or provider error text.
import { createHmac, timingSafeEqual } from 'node:crypto';

export class StripeError extends Error {
  constructor(code, status = 0) { super(code); this.code = code; this.status = status; }
}

// Stripe's form encoding: nested objects and arrays as key[sub][0]=value.
export function formEncode(value, prefix = '', out = new URLSearchParams()) {
  if (value === undefined || value === null) return out;
  if (Array.isArray(value)) { value.forEach((item, i) => formEncode(item, `${prefix}[${i}]`, out)); return out; }
  if (typeof value === 'object') { for (const [key, item] of Object.entries(value)) formEncode(item, prefix ? `${prefix}[${key}]` : key, out); return out; }
  out.append(prefix, typeof value === 'boolean' ? String(value) : String(value));
  return out;
}

export function createStripeClient({ secretKey, fetchImpl = fetch, timeoutMs = 15000 }) {
  if (typeof secretKey !== 'string' || !/^(sk|rk)_(live|test)_[A-Za-z0-9]{10,}$/.test(secretKey.trim())) throw new StripeError('STRIPE_CONFIG_INVALID');
  const key = secretKey.trim();
  async function call(method, path, { body, idempotencyKey } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`https://api.stripe.com/v1${path}`, {
        method,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${key}`,
          'Stripe-Version': '2025-03-31.basil',
          ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        body: body ? formEncode(body).toString() : undefined,
      });
      let data = null;
      try { data = await response.json(); } catch { /* handled below */ }
      if (!response.ok || !data) throw new StripeError(response.status === 429 ? 'STRIPE_RATE_LIMITED' : response.status >= 500 ? 'STRIPE_UNAVAILABLE' : 'STRIPE_REJECTED', response.status);
      return data;
    } catch (error) {
      if (error instanceof StripeError) throw error;
      throw new StripeError(error?.name === 'AbortError' ? 'STRIPE_TIMEOUT' : 'STRIPE_NETWORK');
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    createExpressAccount: ({ email, businessName, expertId }, idempotencyKey) => call('POST', '/accounts', { idempotencyKey, body: {
      type: 'express', country: 'AU', ...(email ? { email } : {}),
      capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
      business_profile: { name: businessName, mcc: '7542', product_description: 'Mobile car repair and cleaning booked through Skycar' },
      metadata: { skycar_expert_id: expertId },
    } }),
    retrieveAccount: id => call('GET', `/accounts/${encodeURIComponent(id)}`),
    createAccountLink: ({ account, refreshUrl, returnUrl }) => call('POST', '/account_links', { body: { account, refresh_url: refreshUrl, return_url: returnUrl, type: 'account_onboarding' } }),
    createLoginLink: account => call('POST', `/accounts/${encodeURIComponent(account)}/login_links`, {}),
    createEmbeddedCheckout: (params, idempotencyKey) => call('POST', '/checkout/sessions', { idempotencyKey, body: {
      mode: 'payment', ui_mode: 'embedded', return_url: params.returnUrl,
      ...(params.customerEmail ? { customer_email: params.customerEmail } : {}),
      line_items: [{ quantity: 1, price_data: { currency: 'aud', unit_amount: params.amountCents, product_data: { name: params.description } } }],
      // Separate charge: the money stays in Skycar's balance until the work is confirmed.
      payment_intent_data: {
        transfer_group: `journey_${params.journeyId}`,
        description: params.description,
        metadata: { skycar_journey_id: params.journeyId, skycar_quote_id: params.quoteId },
      },
      metadata: { skycar_journey_id: params.journeyId, skycar_quote_id: params.quoteId },
      expires_at: params.expiresAt,
    } }),
    retrieveCheckoutSession: id => call('GET', `/checkout/sessions/${encodeURIComponent(id)}`),
    retrievePaymentIntent: id => call('GET', `/payment_intents/${encodeURIComponent(id)}`),
    // Pay the technician's share from the original charge (source_transaction), so it cannot fail for
    // lack of balance and cannot be sent twice (idempotency key per payment).
    createTransfer: ({ amountCents, destination, sourceCharge, journeyId, paymentId }, idempotencyKey) => call('POST', '/transfers', { idempotencyKey, body: {
      amount: amountCents, currency: 'aud', destination, source_transaction: sourceCharge,
      transfer_group: `journey_${journeyId}`, description: 'Skycar job payout',
      metadata: { skycar_journey_id: journeyId, skycar_payment_id: paymentId },
    } }),
    expireCheckoutSession: id => call('POST', `/checkout/sessions/${encodeURIComponent(id)}/expire`, { body: {} }),
  };
}

// Verify the Stripe-Signature header (t=...,v1=...) against the raw body. Returns the parsed event.
export function verifyStripeWebhook(rawBody, header, secret, { toleranceSeconds = 300, now = Date.now() } = {}) {
  if (typeof secret !== 'string' || !secret.startsWith('whsec_')) throw new StripeError('WEBHOOK_CONFIG_INVALID');
  if (typeof header !== 'string' || header.length > 2000) throw new StripeError('WEBHOOK_SIGNATURE_INVALID');
  const parts = header.split(',').map(p => p.trim().split('='));
  const timestamp = Number(parts.find(([k]) => k === 't')?.[1]);
  const signatures = parts.filter(([k, v]) => k === 'v1' && /^[0-9a-f]{64}$/.test(v ?? '')).map(([, v]) => v);
  if (!Number.isInteger(timestamp) || !signatures.length) throw new StripeError('WEBHOOK_SIGNATURE_INVALID');
  if (Math.abs(now / 1000 - timestamp) > toleranceSeconds) throw new StripeError('WEBHOOK_SIGNATURE_EXPIRED');
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest();
  if (!signatures.some(sig => timingSafeEqual(Buffer.from(sig, 'hex'), expected))) throw new StripeError('WEBHOOK_SIGNATURE_INVALID');
  let event;
  try { event = JSON.parse(rawBody); } catch { throw new StripeError('WEBHOOK_PAYLOAD_INVALID'); }
  if (!event || typeof event.id !== 'string' || !/^evt_/.test(event.id) || typeof event.type !== 'string') throw new StripeError('WEBHOOK_PAYLOAD_INVALID');
  return event;
}

// Skycar's share in cents, rounded to the nearest cent. 1500 basis points = 15%.
export function platformFeeCents(amountCents, basisPoints) {
  if (!Number.isInteger(amountCents) || amountCents < 1) throw new StripeError('AMOUNT_INVALID');
  if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > 5000) throw new StripeError('FEE_CONFIG_INVALID');
  return Math.round(amountCents * basisPoints / 10000);
}
