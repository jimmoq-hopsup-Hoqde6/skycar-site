import 'server-only';
// Money for extra work (D-018). Each extra is its own Stripe payment, refund and technician payout, so the booked
// job's payment is never touched. The Stripe steps are the ones the booked job uses.
import { createFullRefund, createTechnicianTransfer, findTechnicianTransfer, listRefunds, retrievePaymentIntent, retrieveRefund } from '@/server/payments/stripe';
import type { paidCareCheckout } from '@/server/payments/stripe-core.mjs';
import { isDefinitiveStripeFailure, runRefund, runRefundCheck } from '@/server/care/refund-flow.mjs';
import { reserveOn } from '@/domain/technician/reserve.mjs';
import { releasePayout } from '@/server/care/payout-release.mjs';
import { alertStaff } from '@/server/notifications/run';
import type { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { JourneyError } from './journey/http';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
type Refund = { id: string; status: string; amount: number; attempt: string | null };
const RPC_ERRORS = new Set(['NOT_FOUND', 'INVALID_TRANSITION', 'VALIDATION_FAILED', 'IDEMPOTENCY_CONFLICT', 'TECHNICIAN_PAID', 'PAYOUT_IN_FLIGHT', 'PAYMENT_REQUIRED']);

export async function extraWorkRpc<T>(db: Db, name: string, values: Record<string, unknown>) {
  const { data, error } = await db.rpc(name, values);
  if (error) throw new JourneyError(RPC_ERRORS.has(error.message) ? error.message : 'UNAVAILABLE');
  return data as T;
}

export async function recordExtraWorkPaid(db: Db, paid: NonNullable<ReturnType<typeof paidCareCheckout>>) {
  const result = await extraWorkRpc<'held' | 'late' | 'duplicate' | 'mismatch' | 'unknown'>(db, 'care_extra_work_mark_paid', {
    p_id: paid.paymentId, p_session: paid.sessionId, p_payment_intent: paid.paymentIntentId, p_amount_cents: paid.amountCents, p_currency: paid.currency,
  });
  if (result === 'late' || result === 'duplicate' || result === 'mismatch') {
    console.error(JSON.stringify({ event: 'care_payment_needs_refund', reason: result, extra_work_id: paid.paymentId, session: paid.sessionId, payment_intent: paid.paymentIntentId }));
    alertStaff('extra_payment_to_refund', paid.journeyId, paid.sessionId);
  }
  return result;
}

export async function syncExtraWorkRefunds(db: Db, paymentIntent: string, refunds: Refund[], attemptNotCreated: boolean) {
  const result = await extraWorkRpc<string>(db, 'care_extra_refund_sync', { p_payment_intent: paymentIntent, p_refunds: refunds, p_attempt_not_created: attemptNotCreated });
  if (result === 'partial') console.error(JSON.stringify({ event: 'care_partial_refund_in_stripe', payment_intent: paymentIntent }));
  return result;
}

type Begun = { payment_id: string; stripe_payment_intent_id: string; amount_cents: number; requested_cents: number; stripe_refund_id: string | null; attempt_id: string | null; source: string; resumed: boolean };

/** Refunds one extra in full. Without a reason it only follows up a refund already in progress. */
export async function refundExtraWork(db: Db, journeyId: string, id: string, actor: string, reason: string | null) {
  let intent = '';
  const begin = async () => {
    const row = (await extraWorkRpc<Begun[]>(db, 'care_extra_refund_begin', { p_id: id, p_journey: journeyId, p_actor: actor, p_reason: reason }))[0];
    intent = row.stripe_payment_intent_id;
    return row;
  };
  const deps = {
    createRefund: (input: { paymentId: string; paymentIntent: string; attemptId: string }) => createFullRefund({ ...input, journeyId }),
    retrieveRefund, listRefunds,
    apply: (_payment: string, attempt: string, refund: string, status: string, amount: number) => syncExtraWorkRefunds(db, intent, [{ id: refund, status, amount, attempt }], false),
    sync: (paymentIntent: string, refunds: Refund[], notCreated: boolean) => syncExtraWorkRefunds(db, paymentIntent, refunds, notCreated),
    isDefinitiveFailure: isDefinitiveStripeFailure,
  };
  let status: string;
  try {
    status = reason !== null ? await runRefund({ ...deps, begin }) : await runRefundCheck({
      ...deps,
      resume: async () => {
        try { return await begin(); } catch (error) {
          if (error instanceof JourneyError && error.code === 'VALIDATION_FAILED') return null;
          throw error;
        }
      },
      currentStatus: async () => {
        const { data, error } = await db.from('care_extra_work').select('payment_status').eq('id', id).single();
        if (error) throw new JourneyError('UNAVAILABLE');
        return data.payment_status;
      },
    });
  } catch (error) { throw error instanceof JourneyError ? error : new JourneyError('UNAVAILABLE'); }
  if (reason !== null && (status === 'held' || status === 'partial')) throw new JourneyError('REFUND_FAILED');
  return { status };
}

/** When staff refund the whole job, the extra work goes back too. Anything that fails stays on the page with its own refund button. */
export async function refundAllExtraWork(db: Db, journeyId: string, actor: string, reason: string | null) {
  const { data, error } = await db.from('care_extra_work').select('id').eq('journey_id', journeyId).eq('payment_status', reason === null ? 'refunding' : 'held');
  if (error) console.error(JSON.stringify({ event: 'extra_work_not_refunded', journey_id: journeyId }));
  for (const { id } of data ?? []) {
    try { await refundExtraWork(db, journeyId, id, actor, reason); }
    catch { console.error(JSON.stringify({ event: 'extra_work_not_refunded', journey_id: journeyId, extra_work_id: id })); }
  }
}

/** Pays the technician for approved extra work once both sides confirmed the job. Safe to repeat: it never pays twice. */
export async function releaseExtraWorkPayouts(db: Db, journeyId: string) {
  const { data, error } = await db.from('care_extra_work').select('id, total_price_cents').eq('journey_id', journeyId).eq('status', 'approved').neq('payout_status', 'transferred');
  if (error) throw new JourneyError('UNAVAILABLE');
  for (const { id, total_price_cents } of data) {
    let outcome = 'pending';
    try {
      outcome = await releasePayout({
        prepare: async () => (await extraWorkRpc<unknown[]>(db, 'care_extra_payout_prepare', { p_id: id }))[0],
        // Extra work is always paid by card in full, so its own charge covers the payout.
        funding: async () => ({ card_cents: total_price_cents, refusals: 0 }),
        claim: async () => (await extraWorkRpc<unknown[]>(db, 'care_extra_payout_claim', { p_id: id }))[0],
        keepBack: (_payout: string, reconcile: boolean) => extraWorkRpc<number>(db, 'care_reserve_hold', { p_payout: null, p_extra: id, p_on: reserveOn(process.env), p_reconcile: reconcile }),
        findTransfer: findTechnicianTransfer, retrievePaymentIntent, createTransfer: createTechnicianTransfer,
        recordAttempt: (_payout: string, token: string, transfer: string | null, result: string) => extraWorkRpc<string>(db, 'care_extra_payout_record', { p_id: id, p_token: token, p_transfer: transfer, p_outcome: result }),
        isDefinitiveFailure: isDefinitiveStripeFailure,
      }, journeyId);
    } catch { /* left for staff to retry */ }
    if (outcome !== 'transferred') console.error(JSON.stringify({ event: 'care_payout_pending', journey_id: journeyId, extra_work_id: id, outcome }));
  }
}
