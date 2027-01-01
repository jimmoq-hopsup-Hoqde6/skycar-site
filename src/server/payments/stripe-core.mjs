// Stripe helpers with no network access, so they can be unit tested (#54).
import { createHmac, timingSafeEqual } from 'node:crypto';

export class StripeConfigurationError extends Error {
  constructor(name) { super(`${name} is missing or invalid`); }
}

const clean = value => {
  if (typeof value !== 'string') return '';
  let key = value.trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) key = key.slice(1, -1).trim();
  return key;
};

// Test keys only outside production, live keys only in production, so test and live never mix.
export function stripeSecretKey(value, environment) {
  const key = clean(value);
  const live = /^(sk|rk)_live_[A-Za-z0-9]{10,}$/.test(key), test = /^(sk|rk)_test_[A-Za-z0-9]{10,}$/.test(key);
  if (environment === 'production' ? !live : !test) throw new StripeConfigurationError('STRIPE_SECRET_KEY');
  return key;
}

export function stripeWebhookSecret(value) {
  const key = clean(value);
  if (!/^whsec_[A-Za-z0-9+/=]{10,}$/.test(key)) throw new StripeConfigurationError('STRIPE_WEBHOOK_SECRET');
  return key;
}

// Verifies a Stripe-Signature header (scheme v1) over the exact raw request body.
// Returns the parsed event, or null when the signature, timestamp or body is not acceptable.
export function verifyStripeEvent(rawBody, header, secret, { nowSeconds = Math.floor(Date.now() / 1000), toleranceSeconds = 300 } = {}) {
  if (typeof rawBody !== 'string' || typeof header !== 'string' || header.length > 2048) return null;
  let timestamp = null; const signatures = [];
  for (const part of header.split(',')) {
    const at = part.indexOf('=');
    if (at < 1) continue;
    const name = part.slice(0, at).trim(), value = part.slice(at + 1).trim();
    if (name === 't' && /^\d{1,12}$/.test(value)) timestamp = Number(value);
    if (name === 'v1' && /^[0-9a-f]{64}$/.test(value)) signatures.push(Buffer.from(value, 'hex'));
  }
  if (timestamp === null || !signatures.length || Math.abs(nowSeconds - timestamp) > toleranceSeconds) return null;
  const expected = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`, 'utf8').digest();
  if (!signatures.some(signature => timingSafeEqual(signature, expected))) return null;
  try {
    const event = JSON.parse(rawBody);
    return event && typeof event === 'object' && typeof event.type === 'string' && event.data && typeof event.data.object === 'object' ? event : null;
  } catch { return null; }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Reads a paid Checkout Session that Skycar created for a Care payment, or returns null.
export function paidCareCheckout(session) {
  if (!session || typeof session !== 'object' || session.object !== 'checkout.session') return null;
  const paymentId = session.metadata?.skycar_payment_id, journeyId = session.metadata?.skycar_journey_id;
  if (session.mode !== 'payment' || session.payment_status !== 'paid' || !UUID.test(paymentId ?? '') || !UUID.test(journeyId ?? '')) return null;
  const intent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  if (!/^cs_(test|live)_[A-Za-z0-9]{1,250}$/.test(session.id ?? '') || !/^pi_[A-Za-z0-9]{1,250}$/.test(intent ?? '')) return null;
  if (!Number.isSafeInteger(session.amount_total) || session.amount_total < 1 || typeof session.currency !== 'string') return null;
  return { paymentId, journeyId, sessionId: session.id, paymentIntentId: intent, amountCents: session.amount_total, currency: session.currency };
}

export function careCheckoutParams(input) {
  return {
    mode: 'payment',
    ui_mode: 'embedded_page',
    return_url: input.returnUrl,
    client_reference_id: input.journeyId,
    customer_email: input.customerEmail,
    line_items: [{
      quantity: 1,
      price_data: { currency: 'aud', unit_amount: input.amountCents, product_data: { name: input.description.slice(0, 250) } },
    }],
    // Left out when undefined. Stripe then shows every payment method that is switched on in its dashboard.
    excluded_payment_method_types: input.excludedMethods,
    metadata: { skycar_payment_id: input.paymentId, skycar_journey_id: input.journeyId },
    payment_intent_data: { metadata: { skycar_payment_id: input.paymentId, skycar_journey_id: input.journeyId } },
  };
}

// Form-encodes nested Stripe parameters: {a:{b:1}} -> "a[b]=1".
export function stripeForm(params) {
  const out = new URLSearchParams();
  const add = (prefix, value) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) value.forEach((item, index) => add(`${prefix}[${index}]`, item));
    else if (typeof value === 'object') for (const [key, item] of Object.entries(value)) add(prefix ? `${prefix}[${key}]` : key, item);
    else out.append(prefix, String(value));
  };
  add('', params);
  return out.toString();
}

// A technician's connected account can receive Skycar transfers and pay out to their bank.
export function accountReadyForPayouts(account) {
  return !!account && typeof account === 'object' && account.object === 'account' &&
    /^acct_[A-Za-z0-9]{1,250}$/.test(account.id ?? '') && account.capabilities?.transfers === 'active' && account.payouts_enabled === true;
}

// Express connected account (Accounts v2) for an Australian technician: Skycar pays Stripe's fees and
// carries losses; the technician only receives transfers (D-013). Stripe requires a contact email.
export function technicianAccountParams({ expertId, email }) {
  return {
    contact_email: email,
    dashboard: 'express',
    identity: { country: 'AU' },
    defaults: { responsibilities: { fees_collector: 'application', losses_collector: 'application' } },
    configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
    metadata: { skycar_expert_id: expertId },
  };
}

// Transfer of a technician's payout from the held customer charge, or from Skycar's balance when no charge is
// given. The metadata lets an earlier transfer be found, so retries can never pay the technician twice.
/** @param {{ payoutId: string, journeyId: string, amountCents: number, destination: string, sourceCharge?: string }} input */
export function technicianTransferParams({ payoutId, journeyId, amountCents, destination, sourceCharge }) {
  return {
    amount: amountCents,
    currency: 'aud',
    destination,
    source_transaction: sourceCharge,
    transfer_group: `care-journey-${journeyId}`,
    metadata: { skycar_payout_id: payoutId, skycar_journey_id: journeyId },
  };
}

// The payment intent whose refunds changed, from a charge.refunded charge or a refund.* refund object.
// The refund details themselves are always read from Stripe's refund list (review of #197): the charge's
// refunds field is not included by default.
export function refundActivityPaymentIntent(object) {
  if (!object || typeof object !== 'object') return null;
  if (object.object !== 'charge' && object.object !== 'refund') return null;
  const intent = typeof object.payment_intent === 'string' ? object.payment_intent : object.payment_intent?.id;
  return /^pi_[A-Za-z0-9]{1,250}$/.test(intent ?? '') ? intent : null;
}

// What to log when Stripe refuses a request. Never the parameters sent; ids are left out of the path, and
// emails and keys out of Stripe's own explanation.
const shortText = (value, max) => (typeof value === 'string' && value ? value.slice(0, max) : null);
export function stripeFailureLog({ method, path, status, requestId, body }) {
  const error = body && typeof body === 'object' && body.error && typeof body.error === 'object' ? body.error : {};
  const reason = typeof error.message === 'string'
    ? error.message.replace(/[^\s@]+@[^\s@]+/g, '[email]').replace(/\b(?:sk|rk|pk|whsec)_[^\s,;]+/g, '[key]') : null;
  return {
    event: 'stripe_request_failed', method, path: path.split('/').map(part => (/^[a-z]+(_[a-z]+)*$/.test(part) ? part : ':id')).join('/'),
    status, type: shortText(error.type, 60), code: shortText(error.code, 80), reason: shortText(reason, 300), stripe_request_id: shortText(requestId, 80),
  };
}
