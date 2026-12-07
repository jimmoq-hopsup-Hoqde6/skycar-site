// Supabase (service role) storage for payments (#54). Throws PaymentError('UNAVAILABLE') on any
// database error, never passes database text on.
import { PaymentError } from './payment-service.mjs';

const fail = () => { throw new PaymentError('UNAVAILABLE'); };
const check = result => { if (result.error) fail(); return result.data; };
const PAYMENT_COLUMNS = 'id,journey_id,quote_id,expert_id,stripe_account_id,amount_cents,platform_fee_cents,technician_cents,stripe_charge_id,stripe_transfer_id,status,stripe_checkout_session_id,stripe_payment_intent_id,session_expires_at,paid_at';

export function supabasePaymentStore(db) {
  return {
    async journey(id) {
      const journey = check(await db.from('care_journeys').select('id,state,completion_review_state,selected_quote_id,expert_id,account_request_id,guest_request_id').eq('id', id).maybeSingle());
      if (!journey) return null;
      let quote = null;
      if (journey.selected_quote_id) quote = check(await db.from('care_reviewed_quotes').select('id,total_price_cents').eq('id', journey.selected_quote_id).maybeSingle());
      let service = null;
      if (journey.account_request_id) service = check(await db.from('care_requests').select('service').eq('id', journey.account_request_id).maybeSingle())?.service ?? null;
      else if (journey.guest_request_id) service = check(await db.from('care_guest_requests').select('payload').eq('id', journey.guest_request_id).maybeSingle())?.payload?.service ?? null;
      return { id: journey.id, state: journey.state, completion_review_state: journey.completion_review_state, expert_id: journey.expert_id, quote, service };
    },
    paidPayment: async journeyId => check(await db.from('care_journey_payments').select(PAYMENT_COLUMNS).eq('journey_id', journeyId).in('status', ['paid', 'released', 'refunded']).maybeSingle()),
    openPayment: async journeyId => check(await db.from('care_journey_payments').select(PAYMENT_COLUMNS).eq('journey_id', journeyId).eq('status', 'open').maybeSingle()),
    async paymentCount(journeyId) {
      const result = await db.from('care_journey_payments').select('id', { count: 'exact', head: true }).eq('journey_id', journeyId);
      if (result.error) fail();
      return result.count ?? 0;
    },
    async insertPayment(row) { check(await db.from('care_journey_payments').insert(row).select('id').single()); },
    async expirePayment(id) { check(await db.from('care_journey_payments').update({ status: 'expired', updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'open').select('id')); },
    paymentBySession: async sessionId => typeof sessionId === 'string'
      ? check(await db.from('care_journey_payments').select(PAYMENT_COLUMNS).eq('stripe_checkout_session_id', sessionId).maybeSingle()) : null,
    async markPaid(id, paymentIntent) {
      const now = new Date().toISOString();
      check(await db.from('care_journey_payments').update({ status: 'paid', paid_at: now, updated_at: now, stripe_payment_intent_id: paymentIntent })
        .eq('id', id).in('status', ['open', 'expired']).select('id'));
    },
    async markReleased(id, transferId, chargeId) {
      const now = new Date().toISOString();
      check(await db.from('care_journey_payments').update({ status: 'released', released_at: now, updated_at: now, stripe_transfer_id: transferId, stripe_charge_id: chargeId })
        .eq('id', id).eq('status', 'paid').select('id'));
    },
    // Held payments whose customer has confirmed the work (for the release sweep).
    async releasableJourneys(limit = 25) {
      const held = check(await db.from('care_journey_payments').select('journey_id').eq('status', 'paid').order('paid_at').limit(200));
      if (!held.length) return [];
      const ready = check(await db.from('care_journeys').select('id').in('id', held.map(p => p.journey_id)).eq('state', 'completed').eq('completion_review_state', 'confirmed').limit(limit));
      return ready.map(j => j.id);
    },
    async markRefunded(paymentIntent) {
      const rows = check(await db.from('care_journey_payments').update({ status: 'refunded', updated_at: new Date().toISOString() })
        .eq('stripe_payment_intent_id', paymentIntent).eq('status', 'paid').select('id'));
      return rows.length > 0;
    },
    seenEvent: async id => Boolean(check(await db.from('care_stripe_events').select('id').eq('id', id).maybeSingle())),
    async recordEvent(id, type) {
      const result = await db.from('care_stripe_events').insert({ id, type: type.slice(0, 100) });
      if (!result.error) return true;
      if (result.error.code === '23505') return false;
      fail();
    },
    payoutAccount: async expertId => check(await db.from('care_expert_payout_accounts').select('expert_id,stripe_account_id,details_submitted,charges_enabled,payouts_enabled').eq('expert_id', expertId).maybeSingle()),
    insertPayoutAccount: async (expertId, accountId) => check(await db.from('care_expert_payout_accounts')
      .insert({ expert_id: expertId, stripe_account_id: accountId }).select('expert_id,stripe_account_id,details_submitted,charges_enabled,payouts_enabled').single()),
    async updatePayoutAccount(accountId, fields) {
      if (typeof accountId !== 'string') return false;
      const rows = check(await db.from('care_expert_payout_accounts').update({ ...fields, updated_at: new Date().toISOString() }).eq('stripe_account_id', accountId).select('expert_id'));
      return rows.length > 0;
    },
  };
}
