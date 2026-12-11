import 'server-only';
// Care checkout (#54, D-012): the customer pays once Skycar has confirmed the booking, and Skycar holds
// the money until the job is done and both sides confirm.
import { JourneyError } from './http';
import type { JourneyAccess } from './repository';
import { createCareCheckoutSession, retrieveCheckoutSession, expireCheckoutSession, createFullRefund } from '@/server/payments/stripe';
import { paidCareCheckout } from '@/server/payments/stripe-core.mjs';
import { paymentAllowsWorkStart } from '@/domain/care/payment-rules.mjs';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
type Started = { payment_id: string; status: 'awaiting_payment' | 'held'; amount_cents: number; currency: string; previous_checkout_session_id: string | null };
type PaidCheckout = NonNullable<ReturnType<typeof paidCareCheckout>>;

const RPC_ERRORS = new Set(['NOT_FOUND', 'INVALID_TRANSITION', 'VALIDATION_FAILED']);
function rpcError(error: { message?: string } | null): never {
  throw new JourneyError(error?.message && RPC_ERRORS.has(error.message) ? error.message : 'UNAVAILABLE');
}

export async function careCheckout(access: JourneyAccess, appOrigin: string) {
  if (access.admin) throw new JourneyError('FORBIDDEN');
  const started = await access.db.rpc('care_payment_start', { p_journey: access.id });
  if (started.error) rpcError(started.error);
  const payment = (started.data as Started[] | null)?.[0];
  if (!payment) throw new JourneyError('UNAVAILABLE');
  if (payment.status === 'held') return { status: 'held' as const };
  if (payment.previous_checkout_session_id) await expireCheckoutSession(payment.previous_checkout_session_id);
  let session;
  try {
    session = await createCareCheckoutSession({
      paymentId: payment.payment_id,
      journeyId: access.id,
      amountCents: payment.amount_cents,
      description: `Skycar ${access.source.service === 'cleaning' ? 'car care' : 'repair'}: ${access.source.vehicle}`,
      returnUrl: `${appOrigin}/care/journey/${access.id}?checkout_session={CHECKOUT_SESSION_ID}`,
    });
  } catch { throw new JourneyError('UNAVAILABLE'); }
  if (typeof session.client_secret !== 'string' || !/^cs_(test|live)_/.test(session.id)) throw new JourneyError('UNAVAILABLE');
  const attached = await access.db.rpc('care_payment_attach_session', { p_payment: payment.payment_id, p_session: session.id });
  if (attached.error) { await expireCheckoutSession(session.id); rpcError(attached.error); }
  return { status: 'awaiting_payment' as const, client_secret: session.client_secret, amount_cents: payment.amount_cents };
}

// Records a paid session. Shared by the webhook and the customer's return to Skycar.
export async function recordPaidCheckout(db: Db, paid: PaidCheckout) {
  const marked = await db.rpc('care_payment_mark_held', {
    p_payment: paid.paymentId, p_session: paid.sessionId, p_payment_intent: paid.paymentIntentId,
    p_amount_cents: paid.amountCents, p_currency: paid.currency,
  });
  if (marked.error) throw new JourneyError('UNAVAILABLE');
  const result = marked.data as 'held' | 'duplicate' | 'mismatch' | 'unknown';
  if (result === 'duplicate' || result === 'mismatch') {
    // A second or wrong-amount payment: Skycar operations must refund it in Stripe. No card data is logged.
    console.error(JSON.stringify({ event: 'care_payment_needs_refund', reason: result, payment_id: paid.paymentId, session: paid.sessionId, payment_intent: paid.paymentIntentId }));
  }
  return result;
}

// The customer came back from Stripe: confirm with Stripe directly so the page does not wait for the webhook.
export async function confirmCheckoutReturn(access: JourneyAccess, sessionId: string) {
  if (!/^cs_(test|live)_[A-Za-z0-9]{1,250}$/.test(sessionId)) throw new JourneyError('VALIDATION_FAILED');
  let session;
  try { session = await retrieveCheckoutSession(sessionId); } catch { throw new JourneyError('UNAVAILABLE'); }
  const paid = paidCareCheckout(session);
  if (!paid) return { status: session.status === 'open' ? 'awaiting_payment' as const : 'not_paid' as const };
  if (paid.journeyId !== access.id) throw new JourneyError('NOT_FOUND');
  const result = await recordPaidCheckout(access.db, paid);
  return { status: result === 'held' ? 'held' as const : 'needs_review' as const };
}

// D-014: full refund by Skycar operations only, with the approver and reason recorded. Refused once the
// technician has been paid. If Stripe refuses, the payment returns to held.
export async function refundCarePayment(db: Db, journeyId: string, actor: string, reason: string) {
  const begun = await db.rpc('care_refund_begin', { p_journey: journeyId, p_actor: actor, p_reason: reason });
  if (begun.error) {
    if (begun.error.message === 'TECHNICIAN_PAID') throw new JourneyError('TECHNICIAN_PAID');
    rpcError(begun.error);
  }
  const row = (begun.data as { payment_id: string; stripe_payment_intent_id: string; amount_cents: number }[] | null)?.[0];
  if (!row) throw new JourneyError('UNAVAILABLE');
  let refundId: string | null = null;
  try {
    const refund = await createFullRefund({ paymentId: row.payment_id, journeyId, paymentIntent: row.stripe_payment_intent_id });
    refundId = /^(re|pyr)_[A-Za-z0-9]{1,250}$/.test(refund.id) && refund.status !== 'failed' && refund.status !== 'canceled' ? refund.id : null;
  } catch { refundId = null; }
  const finished = await db.rpc('care_refund_finish', { p_payment: row.payment_id, p_refund: refundId });
  if (finished.error) throw new JourneyError('UNAVAILABLE');
  if (finished.data !== 'refunded') throw new JourneyError('REFUND_FAILED');
  return { refunded_cents: row.amount_cents };
}

// A full refund made in the Stripe dashboard (charge.refunded webhook).
export async function recordDashboardRefund(db: Db, charge: { paymentIntentId: string; refundId: string | null; amountRefunded: number }) {
  if (!charge.refundId) return 'unknown';
  const result = await db.rpc('care_refund_record_external', { p_payment_intent: charge.paymentIntentId, p_refund: charge.refundId, p_amount_refunded: charge.amountRefunded });
  if (result.error) throw new JourneyError('UNAVAILABLE');
  if (result.data === 'partial') console.error(JSON.stringify({ event: 'care_partial_refund_in_stripe', payment_intent: charge.paymentIntentId }));
  return result.data as string;
}

// Work can only start once the customer's payment is held (owner instruction, 11 Dec 2026). Payments only
// move from awaiting to held, so checking before the start command cannot be undone by a race.
export async function workStartPaymentHeld(db: Db, journeyId: string) {
  const summary = await db.rpc('care_payment_summary', { p_journey: journeyId });
  if (summary.error) return 'unavailable' as const;
  return paymentAllowsWorkStart(summary.data) ? 'held' as const : 'not_paid' as const;
}
