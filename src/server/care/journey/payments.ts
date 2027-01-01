import 'server-only';
// Care checkout (#54, D-012): the customer pays once Skycar has confirmed the booking, and Skycar holds
// the money until the job is done and both sides confirm.
import { JourneyError } from './http';
import type { JourneyAccess } from './repository';
import { recordExtraWorkPaid, syncExtraWorkRefunds } from '@/server/care/extra-work-payments';
import { createCareCheckoutSession, retrieveCheckoutSession, expireCheckoutSession, createFullRefund, retrieveRefund, listRefunds } from '@/server/payments/stripe';
import { runRefund, runRefundCheck, readRefunds, isDefinitiveStripeFailure } from '@/server/care/refund-flow.mjs';
import { paidCareCheckout } from '@/server/payments/stripe-core.mjs';
import { closeCheckout } from '@/server/payments/close-checkout.mjs';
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
  // A 24-hour job whose 24 hours are over no longer costs extra (D-047).
  const settled = await access.db.rpc('care_rush_settle', { p_id: access.id, p_paying: true });
  if (settled.error) rpcError(settled.error);
  const opened = await openCareCheckout(access.db, { id: access.id, ...access.source }, `${appOrigin}/care/journey/${access.id}?checkout_session={CHECKOUT_SESSION_ID}`);
  return 'session_id' in opened ? { status: opened.status, client_secret: opened.client_secret, amount_cents: opened.amount_cents } : opened;
}

/** Opens the one payment of a booking, for the customer or for whoever pays for them. The caller has checked that they may. */
export async function openCareCheckout(db: Db, job: { id: string; service: string; vehicle: string }, returnUrl: string) {
  const started = await db.rpc('care_payment_start', { p_journey: job.id });
  if (started.error) rpcError(started.error);
  const payment = (started.data as Started[] | null)?.[0];
  if (!payment) throw new JourneyError('UNAVAILABLE');
  if (payment.status === 'held') return { status: 'held' as const };
  if (payment.previous_checkout_session_id) {
    const earlier = await settleEarlierCheckout(db, payment.previous_checkout_session_id);
    if (earlier) return { status: earlier };
  }
  if (payment.amount_cents === 0) {
    // A gift voucher covers the whole price: there is nothing to charge.
    const held = await db.rpc('care_payment_hold_without_card', { p_payment: payment.payment_id });
    if (held.error) rpcError(held.error);
    return { status: 'held' as const };
  }
  let session;
  try {
    session = await createCareCheckoutSession({
      paymentId: payment.payment_id,
      journeyId: job.id,
      amountCents: payment.amount_cents,
      description: `Skycar ${job.service === 'cleaning' ? 'car care' : 'repair'}: ${job.vehicle}`,
      returnUrl,
    });
  } catch { throw new JourneyError('UNAVAILABLE'); }
  if (typeof session.client_secret !== 'string' || !/^cs_(test|live)_/.test(session.id)) throw new JourneyError('UNAVAILABLE');
  const attached = await db.rpc('care_payment_attach_session', { p_payment: payment.payment_id, p_session: session.id });
  if (attached.error) { await expireCheckoutSession(session.id); rpcError(attached.error); }
  return { status: 'awaiting_payment' as const, client_secret: session.client_secret, session_id: session.id, amount_cents: payment.amount_cents };
}

/** Before a new checkout opens: null when the earlier one is closed. If it was paid after all, its payment is recorded instead. */
export async function settleEarlierCheckout(db: Db, sessionId: string) {
  let paid;
  try { paid = await closeCheckout(sessionId, { expire: expireCheckoutSession, retrieve: retrieveCheckoutSession }); }
  catch { throw new JourneyError('UNAVAILABLE'); }
  if (!paid) return null;
  return await recordPaidCheckout(db, paid) === 'held' ? 'held' as const : 'needs_review' as const;
}

// Records a paid session. Shared by the webhook and the customer's return to Skycar.
export async function recordPaidCheckout(db: Db, paid: PaidCheckout) {
  const marked = await db.rpc('care_payment_mark_held', {
    p_payment: paid.paymentId, p_session: paid.sessionId, p_payment_intent: paid.paymentIntentId,
    p_amount_cents: paid.amountCents, p_currency: paid.currency,
  });
  if (marked.error) throw new JourneyError('UNAVAILABLE');
  const result = marked.data as 'held' | 'duplicate' | 'mismatch' | 'unknown';
  // Not a booking payment: it may be for extra work on a job (D-018).
  if (result === 'unknown') return recordExtraWorkPaid(db, paid);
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

// D-014: full refund by Skycar operations only, with the approver and reason recorded. Each approval is
// one attempt with its own Stripe idempotency key. Completes only when Stripe reports that attempt
// succeeded (or the payment is fully refunded); uncertain outcomes stay 'refunding' and can be re-checked
// by running it again. A refund started in the Stripe dashboard is only re-checked, never re-sent.
// Refused once the technician has been paid or while a payout is being sent.
export type SyncRefund = { id: string; status: string; amount: number; attempt: string | null };
async function syncRefunds(db: Db, paymentIntent: string, refunds: SyncRefund[], attemptNotCreated: boolean) {
  const synced = await db.rpc('care_refund_sync', { p_payment_intent: paymentIntent, p_refunds: refunds, p_attempt_not_created: attemptNotCreated });
  if (synced.error) throw new JourneyError('UNAVAILABLE');
  if (synced.data === 'partial') console.error(JSON.stringify({ event: 'care_partial_refund_in_stripe', payment_intent: paymentIntent }));
  return synced.data as string;
}

type Begun = { payment_id: string; stripe_payment_intent_id: string; amount_cents: number; requested_cents: number | null; stripe_refund_id: string | null; attempt_id: string | null; source: string; resumed: boolean };
function refundDeps(db: Db, journeyId: string) {
  return {
    createRefund: ({ paymentId, paymentIntent, attemptId }: { paymentId: string; paymentIntent: string; attemptId: string }) => createFullRefund({ paymentId, journeyId, paymentIntent, attemptId }),
    retrieveRefund,
    listRefunds,
    apply: async (paymentId: string, attemptId: string, refundId: string, status: string, amount: number) => {
      const applied = await db.rpc('care_refund_apply', { p_payment: paymentId, p_attempt: attemptId, p_refund: refundId, p_status: status, p_amount: amount });
      if (applied.error) throw new JourneyError('UNAVAILABLE');
      return applied.data as string;
    },
    sync: (paymentIntent: string, refunds: SyncRefund[], attemptNotCreated: boolean) => syncRefunds(db, paymentIntent, refunds, attemptNotCreated),
    isDefinitiveFailure: isDefinitiveStripeFailure,
  };
}
export function refundError(error: unknown): never {
  if (error instanceof JourneyError) throw error;
  throw new JourneyError('UNAVAILABLE');
}

function refundRpcError(error: { message?: string }): never {
  if (error.message === 'TECHNICIAN_PAID' || error.message === 'PAYOUT_IN_FLIGHT') throw new JourneyError(error.message);
  rpcError(error);
}

export async function refundCarePayment(db: Db, journeyId: string, actor: string, reason: string) {
  // Paid entirely with a gift voucher: the value goes back to the voucher and Stripe isn't involved.
  const withoutCard = await db.rpc('care_refund_without_card', { p_journey: journeyId, p_actor: actor, p_reason: reason });
  if (withoutCard.error) refundRpcError(withoutCard.error);
  if (withoutCard.data === 'refunded') return { status: 'refunded' as const, amount_cents: 0 };
  let begun: Begun | undefined;
  const outcome = await runRefund({
    ...refundDeps(db, journeyId),
    begin: async () => {
      const result = await db.rpc('care_refund_begin', { p_journey: journeyId, p_actor: actor, p_reason: reason });
      if (result.error) refundRpcError(result.error);
      begun = (result.data as Begun[] | null)?.[0];
      return begun;
    },
  }).catch(refundError);
  if (outcome === 'held' || outcome === 'partial') throw new JourneyError('REFUND_FAILED');
  if (outcome !== 'refunded' && outcome !== 'refunding') throw new JourneyError('UNAVAILABLE');
  return { status: outcome, amount_cents: begun?.requested_cents ?? begun?.amount_cents ?? null };
}

// Staff "Check refund status". Can only resume the refund already in progress: care_refund_begin refuses to
// start one without a reason, under the same lock it resumes with, so a page left open after the refund
// failed can't start another.
export async function checkCareRefund(db: Db, journeyId: string, actor: string) {
  const status = await runRefundCheck({
    ...refundDeps(db, journeyId),
    resume: async () => {
      const result = await db.rpc('care_refund_begin', { p_journey: journeyId, p_actor: actor, p_reason: null });
      if (result.error?.message === 'VALIDATION_FAILED') return null;
      if (result.error) rpcError(result.error);
      const row = (result.data as Begun[] | null)?.[0];
      if (!row) throw new JourneyError('UNAVAILABLE');
      return row;
    },
    currentStatus: async () => {
      const summary = await db.rpc('care_payment_summary', { p_journey: journeyId });
      if (summary.error) throw new JourneyError('UNAVAILABLE');
      return (summary.data as { status: string }[] | null)?.[0]?.status ?? 'not_requested';
    },
  }).catch(refundError);
  if (!['held', 'refunding', 'refunded', 'awaiting_payment', 'not_requested'].includes(status)) throw new JourneyError('UNAVAILABLE');
  return { status };
}

// Refund changes reported by Stripe for a payment intent (refund.* and charge.refunded webhooks, including
// refunds made in the Stripe dashboard), reconciled from Stripe's full refund list. Throws if anything
// cannot be read or saved, so Stripe retries the webhook. Returns 'unknown' for a payment that is neither a booking's nor extra work's.
export async function recordStripeRefunds(db: Db, paymentIntent: string) {
  const refunds = await readRefunds(listRefunds, paymentIntent);
  const result = await syncRefunds(db, paymentIntent, refunds, false);
  return result === 'unknown' ? syncExtraWorkRefunds(db, paymentIntent, refunds, false) : result;
}

// Work can only start once the customer's payment is held (owner instruction, 11 Dec 2026). This server
// check refuses a missing payment; the database re-checks inside the start transaction and refuses any
// payment that is not held, so a refund starting in between cannot be overtaken (review of #197).
export async function workStartPaymentHeld(db: Db, journeyId: string) {
  const summary = await db.rpc('care_payment_summary', { p_journey: journeyId });
  if (summary.error) return 'unavailable' as const;
  return paymentAllowsWorkStart(summary.data) ? 'held' as const : 'not_paid' as const;
}
