import 'server-only';
// Extra work on site (D-018): the technician sends it, the customer approves and pays or says no, staff can refund it.
import { readExtraWorkCommand, readExtraWorkView } from '@/domain/care/extra-work.mjs';
import { featureEnabled } from '@/server/env';
import { emailCustomerNow } from '@/server/notifications/run';
import { createCareCheckoutSession, expireCheckoutSession } from '@/server/payments/stripe';
import type { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { JourneyError, commandBody } from './journey/http';
import { settleEarlierCheckout } from './journey/payments';
import { extraWorkRpc, refundExtraWork, releaseExtraWorkPayouts } from './extra-work-payments';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
type Role = 'technician' | 'customer' | 'staff';
type Row = { id: string; status: string; payment_status: string; total_price_cents: number; stripe_checkout_session_id: string | null };
const COLUMNS = 'id,description,total_price_cents,status,payment_status,created_at,paid_at';

/** The caller has already checked that this person may open the job. */
export async function readExtraWork(db: Db, journeyId: string, role: Role) {
  const enabled = featureEnabled('EXTRA_WORK');
  const columns = role === 'customer' ? COLUMNS : `${COLUMNS},technician_price_cents${role === 'staff' ? ',payout_status' : ''}`;
  const { data, error } = await db.from('care_extra_work').select(columns).eq('journey_id', journeyId).order('created_at').limit(20);
  if (error) throw new JourneyError('UNAVAILABLE');
  return readExtraWorkView({ enabled, items: data });
}

export async function extraWorkCommand(request: Request, role: Role) {
  try { return readExtraWorkCommand(await commandBody(request), role); }
  catch (error) { throw error instanceof JourneyError ? error : new JourneyError('VALIDATION_FAILED'); }
}
type Command = Awaited<ReturnType<typeof extraWorkCommand>>;

export async function runTechnicianExtraWork(db: Db, journeyId: string, actor: string, command: Command) {
  if (command.action === 'withdraw') return endExtraWork(db, journeyId, command.id, actor);
  if (!featureEnabled('EXTRA_WORK')) throw new JourneyError('INVALID_TRANSITION');
  const row = await extraWorkRpc<Row>(db, 'care_extra_work_send', {
    p_actor: actor, p_id: command.id, p_journey: journeyId, p_description: command.description, p_price_cents: command.price_cents,
  });
  emailCustomerNow(db, 'extra_work', journeyId, command.id);
  return { status: row.status };
}

/** The customer says no, or the technician (actor) takes it back. An open payment page is closed as well. */
async function endExtraWork(db: Db, journeyId: string, id: string, actor: string | null) {
  const row = await extraWorkRpc<Row>(db, 'care_extra_work_end', { p_actor: actor, p_id: id, p_journey: journeyId });
  if (row.stripe_checkout_session_id) await expireCheckoutSession(row.stripe_checkout_session_id);
  return { status: row.status };
}

/** Finishing the job ends an unanswered request in the database. This closes its payment page too. */
export async function closeExtraWorkCheckout(db: Db, journeyId: string) {
  const { data } = await db.from('care_extra_work').select('stripe_checkout_session_id').eq('journey_id', journeyId).eq('status', 'closed')
    .eq('payment_status', 'none').not('stripe_checkout_session_id', 'is', null);
  for (const row of data ?? []) await expireCheckoutSession(row.stripe_checkout_session_id);
}

export async function runCustomerExtraWork(db: Db, journeyId: string, command: Command, appOrigin: () => string) {
  if (command.action === 'decline') return endExtraWork(db, journeyId, command.id, null);
  if (!featureEnabled('EXTRA_WORK')) throw new JourneyError('INVALID_TRANSITION');
  const row = await extraWorkRpc<Row>(db, 'care_extra_work_pay', { p_id: command.id, p_journey: journeyId });
  if (row.status === 'approved') return { status: 'held' };
  if (row.stripe_checkout_session_id) {
    const earlier = await settleEarlierCheckout(db, row.stripe_checkout_session_id);
    if (earlier) return { status: earlier };
  }
  let session;
  try {
    session = await createCareCheckoutSession({
      paymentId: row.id, journeyId, amountCents: row.total_price_cents, description: 'Skycar extra work',
      returnUrl: `${appOrigin()}/care/journey/${journeyId}?extra_session={CHECKOUT_SESSION_ID}`,
    });
  } catch (error) { throw error instanceof JourneyError ? error : new JourneyError('UNAVAILABLE'); }
  if (typeof session.client_secret !== 'string') throw new JourneyError('UNAVAILABLE');
  try { await extraWorkRpc(db, 'care_extra_work_attach_session', { p_id: row.id, p_session: session.id }); }
  catch (error) { await expireCheckoutSession(session.id); throw error; }
  return { status: 'awaiting_payment', client_secret: session.client_secret };
}

export async function runStaffExtraWork(db: Db, journeyId: string, actor: string, command: Command) {
  if (command.action === 'release_payout') { await releaseExtraWorkPayouts(db, journeyId); return { status: 'checked' }; }
  return refundExtraWork(db, journeyId, command.id, actor, command.action === 'refund' ? command.reason : null);
}
