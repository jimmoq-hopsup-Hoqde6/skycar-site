// Refund flow (#54, D-014, reviews of #197), with storage and Stripe injected so every outcome is tested.
// Each Skycar approval is one attempt with a stable id (idempotency key and refund metadata). A refund only
// completes when Stripe reports the current attempt succeeded for the requested amount, or the payment is
// fully refunded overall. Anything uncertain keeps the payment 'refunding'. Failures are reconciled against
// Stripe's full refund list, so another refund in progress (for example from the Stripe dashboard) keeps
// work and payouts blocked.
//   deps.begin()                       -> {payment_id, stripe_payment_intent_id, amount_cents, stripe_refund_id, attempt_id, source, resumed}
//   deps.createRefund({paymentId, paymentIntent, attemptId}) -> Stripe Refund
//   deps.retrieveRefund(id)            -> Stripe Refund
//   deps.listRefunds(paymentIntent)    -> Stripe Refund[] for that payment intent
//   deps.apply(paymentId, attemptId, refundId, status, amount) -> 'refunded' | 'refunding' | ...
//   deps.sync(paymentIntent, refunds, attemptNotCreated)       -> 'refunded' | 'refunding' | 'held' | 'partial' | 'unknown'
//   deps.isDefinitiveFailure(error)    -> true when Stripe definitely refused the request

const REFUND_ID = /^(re|pyr)_[A-Za-z0-9]{1,250}$/;
const ATTEMPT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATUSES = new Set(['pending', 'requires_action', 'succeeded', 'failed', 'canceled']);

// A refund as the database sees it. Throws on anything unreadable: guessing could hide a refund in progress.
export function readRefund(refund) {
  if (!refund || !REFUND_ID.test(refund.id ?? '') || !STATUSES.has(refund.status) || !Number.isSafeInteger(refund.amount) || refund.amount < 0) {
    throw new Error('UNREADABLE_REFUND');
  }
  const attempt = refund.metadata?.skycar_refund_attempt;
  return { id: refund.id, status: refund.status, amount: refund.amount, attempt: ATTEMPT_ID.test(attempt ?? '') ? attempt : null };
}

// All refunds for a payment intent, read for reconciliation. Throws when Stripe cannot be read.
export async function readRefunds(listRefunds, paymentIntent) {
  return (await listRefunds(paymentIntent)).map(readRefund);
}

// What a staff command may do. Only 'refund_payment' can approve a refund; 'check_refund' never can. Pages
// opened before 'check_refund' existed sent their status check as a refund with this fixed reason, so that
// exact text is a check too. Returns null for an invalid payload.
export const LEGACY_CHECK_REASON = 'Re-checking the refund already approved.';
export function readRefundCommand(action, payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const keys = Object.keys(payload);
  if (action === 'check_refund') return keys.length === 0 ? { kind: 'check' } : null;
  if (action !== 'refund_payment' || keys.some(key => key !== 'reason') || typeof payload.reason !== 'string') return null;
  return payload.reason.trim() === LEGACY_CHECK_REASON ? { kind: 'check' } : { kind: 'refund', reason: payload.reason };
}

// Re-check the refund already in progress. deps.resume() returns that refund, or null when there is none (for
// example it failed after the page was opened): then nothing is sent and the current status is reported.
export async function runRefundCheck({ resume, currentStatus, ...deps }) {
  const row = await resume();
  if (!row) return currentStatus();
  if (!row.resumed) throw new Error('UNAVAILABLE');
  const outcome = await runRefund({ ...deps, begin: async () => row });
  return outcome === 'partial' ? 'held' : outcome;
}

export async function runRefund(deps) {
  const row = await deps.begin();
  if (!row?.payment_id || !row.stripe_payment_intent_id || !Number.isSafeInteger(row.amount_cents)) throw new Error('UNAVAILABLE');
  const pi = row.stripe_payment_intent_id;
  const reconcile = async (attemptNotCreated = false) => {
    let refunds;
    try { refunds = await readRefunds(deps.listRefunds, pi); }
    catch { return 'refunding'; }
    return deps.sync(pi, refunds, attemptNotCreated);
  };
  // A refund started outside Skycar: staff can only re-check it.
  if (row.source !== 'skycar') return reconcile();
  if (!row.attempt_id) throw new Error('UNAVAILABLE');

  // Resuming without a known refund id: look before sending. Stripe forgets idempotency keys after about a
  // day, so re-sending an attempt Stripe already has could otherwise create another refund.
  if (row.resumed && !row.stripe_refund_id) {
    let refunds;
    try { refunds = await readRefunds(deps.listRefunds, pi); }
    catch { return 'refunding'; }
    if (refunds.some(known => known.attempt === row.attempt_id)) return deps.sync(pi, refunds, false);
  }

  let refund = null, error = null;
  try {
    refund = readRefund(row.stripe_refund_id
      ? await deps.retrieveRefund(row.stripe_refund_id)
      : await deps.createRefund({ paymentId: row.payment_id, paymentIntent: pi, attemptId: row.attempt_id }));
  } catch (caught) { error = caught; }
  if (refund && refund.attempt === row.attempt_id && ['pending', 'requires_action', 'succeeded'].includes(refund.status)) {
    return deps.apply(row.payment_id, row.attempt_id, refund.id, refund.status, refund.amount);
  }
  // Failed, cancelled, unrelated or unknown: decide from Stripe's full list for this payment.
  const refused = !refund && !row.stripe_refund_id && error !== null && deps.isDefinitiveFailure(error);
  return reconcile(refused);
}

// Stripe definitely refused a request: a 4xx response other than idempotency conflicts and rate limits.
// Timeouts, network errors and 5xx responses are unknown outcomes.
export function isDefinitiveStripeFailure(error) {
  const status = error?.status;
  return Number.isInteger(status) && status >= 400 && status < 500 && status !== 409 && status !== 429;
}
