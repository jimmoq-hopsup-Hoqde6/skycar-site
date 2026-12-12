// Refund flow (#54, D-014, review of #197), with storage and Stripe injected so every outcome is tested.
// A refund only completes when Stripe reports it succeeded for the full amount. Anything uncertain keeps
// the payment 'refunding' (still blocking payouts and work) with the original approver and reason.
//   deps.begin()                         -> {payment_id, stripe_payment_intent_id, amount_cents, stripe_refund_id, resumed}
//   deps.createRefund({paymentId, paymentIntent}) -> Stripe Refund (fixed idempotency key per payment)
//   deps.retrieveRefund(id)              -> Stripe Refund
//   deps.listRefunds(paymentIntent)      -> Stripe Refund[] for that payment intent
//   deps.apply(paymentId, refundId, status, amount) -> 'refunded' | 'refunding' | 'held'
//   deps.isDefinitiveFailure(error)      -> true when Stripe definitely refused the request

const REFUND_ID = /^(re|pyr)_[A-Za-z0-9]{1,250}$/;
const STATUSES = new Set(['pending', 'requires_action', 'succeeded', 'failed', 'canceled']);
const readRefund = refund => refund && REFUND_ID.test(refund.id ?? '') && STATUSES.has(refund.status) && Number.isSafeInteger(refund.amount)
  ? { id: refund.id, status: refund.status, amount: refund.amount } : null;

export async function runRefund(deps) {
  const row = await deps.begin();
  if (!row?.payment_id || !row.stripe_payment_intent_id || !Number.isSafeInteger(row.amount_cents)) throw new Error('UNAVAILABLE');
  const apply = refund => deps.apply(row.payment_id, refund.id, refund.status, refund.amount);
  let createError = null;
  try {
    const refund = readRefund(row.stripe_refund_id
      ? await deps.retrieveRefund(row.stripe_refund_id)
      : await deps.createRefund({ paymentId: row.payment_id, paymentIntent: row.stripe_payment_intent_id }));
    if (refund) return await apply(refund);
  } catch (error) { createError = error; }
  // Unclear outcome: ask Stripe which refunds exist for this payment before changing anything.
  let refunds;
  try { refunds = (await deps.listRefunds(row.stripe_payment_intent_id)).map(readRefund).filter(Boolean); }
  catch { return 'refunding'; }
  const mine = refunds.find(r => r.id === row.stripe_refund_id) ?? refunds.find(r => r.status === 'succeeded') ?? refunds[0];
  if (mine) return await apply(mine);
  if (createError && !row.stripe_refund_id && deps.isDefinitiveFailure(createError)) {
    return await deps.apply(row.payment_id, null, 'not_created', null);
  }
  return 'refunding';
}

// Refund details for a payment intent from Stripe, for webhooks: each refund with the cumulative amount
// that has succeeded. Throws when Stripe cannot be read, so the webhook is retried.
export async function refundsForPaymentIntent(listRefunds, paymentIntent) {
  const refunds = (await listRefunds(paymentIntent)).map(readRefund).filter(Boolean);
  const total = refunds.filter(r => r.status === 'succeeded').reduce((sum, r) => sum + r.amount, 0);
  return refunds.map(r => ({ ...r, totalRefunded: total }));
}

// Stripe definitely refused a request: a 4xx response other than idempotency conflicts and rate limits.
// Timeouts, network errors and 5xx responses are unknown outcomes.
export function isDefinitiveStripeFailure(error) {
  const status = error?.status;
  return Number.isInteger(status) && status >= 400 && status < 500 && status !== 409 && status !== 429;
}
