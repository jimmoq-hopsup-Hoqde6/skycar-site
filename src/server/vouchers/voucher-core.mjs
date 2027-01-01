// Gift voucher rules that touch Stripe, with no network access so they can be unit tested.
import { randomBytes, randomInt } from 'node:crypto';
import { CODE_ALPHABET, CODE_LENGTH } from '../../domain/vouchers/voucher.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SESSION = /^cs_(test|live)_[A-Za-z0-9]{1,250}$/;
const INTENT = /^pi_[A-Za-z0-9]{1,250}$/;
const REFUND_STATUSES = new Set(['pending', 'requires_action', 'succeeded', 'failed', 'canceled']);

export const isCheckoutSessionId = value => typeof value === 'string' && SESSION.test(value);

/** A new secret code and the private link token for one voucher. */
export function newVoucherSecrets() {
  return {
    code: Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(''),
    token: randomBytes(32).toString('hex'),
  };
}

export function voucherCheckoutParams({ voucherId, amountCents, returnUrl, buyerEmail, excludedMethods }) {
  return {
    mode: 'payment',
    ui_mode: 'embedded_page',
    return_url: returnUrl,
    client_reference_id: voucherId,
    customer_email: buyerEmail,
    line_items: [{ quantity: 1, price_data: { currency: 'aud', unit_amount: amountCents, product_data: { name: 'Skycar gift voucher' } } }],
    excluded_payment_method_types: excludedMethods,
    metadata: { skycar_voucher_id: voucherId },
    payment_intent_data: { metadata: { skycar_voucher_id: voucherId } },
  };
}

/** A paid Checkout Session that Skycar made for a voucher, or null. */
export function paidVoucherCheckout(session) {
  if (!session || typeof session !== 'object' || session.object !== 'checkout.session') return null;
  const voucherId = session.metadata?.skycar_voucher_id;
  if (session.mode !== 'payment' || session.payment_status !== 'paid' || !UUID.test(voucherId ?? '')) return null;
  const intent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  if (!isCheckoutSessionId(session.id) || !INTENT.test(intent ?? '')) return null;
  if (!Number.isSafeInteger(session.amount_total) || session.amount_total < 1 || typeof session.currency !== 'string') return null;
  return { voucherId, sessionId: session.id, paymentIntentId: intent, amountCents: session.amount_total, currency: session.currency };
}

/** What Stripe's refund list means for a voucher. Throws on anything unreadable: guessing could hide a refund. */
export function refundTotals(refunds) {
  const totals = { succeeded: 0, pending: 0, failed: false };
  for (const refund of refunds) {
    if (!refund || !REFUND_STATUSES.has(refund.status) || !Number.isSafeInteger(refund.amount) || refund.amount < 0) throw new Error('UNREADABLE_REFUND');
    if (refund.status === 'succeeded') totals.succeeded += refund.amount;
    else if (refund.status === 'failed' || refund.status === 'canceled') totals.failed = true;
    else totals.pending += refund.amount;
  }
  return totals;
}

/**
 * Refunds an unused voucher in full. The database blocks the voucher first, so it can't be spent while the
 * refund is on its way, and gives it back only when Stripe definitely made no refund. Stripe refuses a
 * second full refund of the same payment, and its list is read before sending, so pressing twice is safe.
 *   deps.begin()                 -> { payment_intent, status }
 *   deps.listRefunds(intent)     -> Stripe Refund[]
 *   deps.createRefund(intent)    -> Stripe Refund
 *   deps.sync(intent, totals, notCreated) -> 'paid' | 'refunding' | 'refunded'
 *   deps.isDefinitiveFailure(error)
 */
export async function runVoucherRefund(deps) {
  const row = await deps.begin();
  if (!INTENT.test(row?.payment_intent ?? '')) throw new Error('UNAVAILABLE');
  if (row.status === 'refunded') return 'refunded';
  const read = async () => refundTotals(await deps.listRefunds(row.payment_intent));
  let totals;
  try { totals = await read(); } catch { return 'refunding'; }
  let notCreated = false;
  if (!totals.succeeded && !totals.pending) {
    try { await deps.createRefund(row.payment_intent); } catch (error) { notCreated = deps.isDefinitiveFailure(error); }
    try { totals = await read(); } catch { return 'refunding'; }
  }
  return deps.sync(row.payment_intent, totals, notCreated);
}
