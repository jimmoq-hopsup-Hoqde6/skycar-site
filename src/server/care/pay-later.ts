import 'server-only';
// Pay-later for bigger jobs (D-049): what a booking's checkout may offer, and what Zip charged once it is paid.
import { payLaterExcluded, payLaterOffered, payLaterRules, payLaterUsed } from '@/domain/care/pay-later.mjs';
import { retrievePaymentIntentWithFee } from '@/server/payments/stripe';
import type { createSupabaseTrustedServerClient } from '@/server/supabase/server';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;

/** Pay-later services to leave out of this booking's checkout. */
export async function bookingCheckoutExcludes(db: Db, journeyId: string, cents: number) {
  if (!payLaterRules(process.env)) return payLaterExcluded(process.env);
  // Without an answer the customer can still pay by card.
  const { data } = await db.from('care_journeys').select('ends_at').eq('id', journeyId).maybeSingle();
  return payLaterExcluded(process.env, payLaterOffered(process.env, { cents, endsAt: data?.ends_at }));
}

/** Saves that a booking was paid with Zip and what it cost. Throws if that fails, so Stripe sends the payment again. */
export async function recordPayLater(db: Db, paid: { paymentId: string; paymentIntentId: string }) {
  if (!payLaterExcluded(process.env)) return;
  const used = payLaterUsed(await retrievePaymentIntentWithFee(paid.paymentIntentId));
  if (!used) return;
  const { error } = await db.rpc('care_pay_later_record', { p_payment: paid.paymentId, p_method: used.method, p_fee_cents: used.fee_cents });
  if (error) throw new Error('PAY_LATER_NOT_SAVED');
}

export async function paidOverTime(db: Db, journeyId: string) {
  const { data } = await db.from('care_pay_later').select('method').eq('journey_id', journeyId).maybeSingle();
  return data?.method === 'zip';
}
