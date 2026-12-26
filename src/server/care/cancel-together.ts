import 'server-only';
// The customer and the technician agree to cancel, and the customer is refunded straight away (D-028).
import { agreedRefundsOn, CANCEL_REASONS, readCancelCommand, type CancelOffer } from '@/domain/care/cancel-together.mjs';
import { alertStaff, emailCustomerNow, emailTechnicianNow, kickJourneyNotifications } from '@/server/notifications/run';
import type { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { runAgreedRefunds } from './agreed-refunds.mjs';
import { extraWorkRpc, refundAllExtraWork } from './extra-work-payments';
import { commandBody, JourneyError } from './journey/http';
import { refundCarePayment } from './journey/payments';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
type Agreed = { offer_id: string; journey_id: string; technician_user_id: string; reason: CancelOffer['reason']; booking_status: string; unsent: boolean };

/** For the customer's booking, the technician's job and staff. An extra: the page opens without it. */
export async function readCancelTogether(db: Db, journeyId: string, state: string | undefined, paid: boolean) {
  if (!agreedRefundsOn(process.env) || !state || !['scheduled', 'in_progress', 'cancelled'].includes(state)) return null;
  const { data, error } = await db.from('care_cancel_offers').select('id,by:offered_by,reason,status').eq('journey_id', journeyId)
    .order('created_at', { ascending: false }).limit(1);
  if (error) return null;
  return { possible: paid && state !== 'cancelled', offer: (data as CancelOffer[])[0] ?? null };
}

/** The caller has checked this person may act on the job. `technician` is their user id, or null for the customer. */
export async function runCancelTogether(request: Request, db: Db, journeyId: string, technician: string | null) {
  let command;
  try { command = readCancelCommand(await commandBody(request)); }
  catch (error) { throw error instanceof JourneyError ? error : new JourneyError('VALIDATION_FAILED'); }
  // Switched off, nobody can start or agree. Taking a question back always works.
  if (command.action !== 'end' && !agreedRefundsOn(process.env)) throw new JourneyError('INVALID_TRANSITION');
  const who = { p_actor: technician, p_id: command.id, p_journey: journeyId };
  if (command.action === 'offer') {
    const offer = await extraWorkRpc<CancelOffer>(db, 'care_cancel_offer', { ...who, p_reason: command.reason });
    if (technician) emailCustomerNow(db, 'cancel_offered', journeyId, offer.id);
    else emailTechnicianNow(db, 'cancel_offered_technician', journeyId, offer.id);
    return { status: offer.status };
  }
  const offer = await extraWorkRpc<CancelOffer>(db, 'care_cancel_answer', { ...who, p_agree: command.action === 'agree' });
  if (offer.status === 'agreed') {
    kickJourneyNotifications();
    if (!technician) emailTechnicianNow(db, 'cancelled_together_technician', journeyId, offer.id);
    await refundAgreedJobs(db, 1, journeyId);
  }
  return { status: offer.status };
}

/** Sends the refund for one agreed job, or follows up all that aren't finished. Safe to repeat: Stripe never refunds twice. */
export async function refundAgreedJobs(db: Db, limit = 25, journeyId: string | null = null) {
  if (!agreedRefundsOn(process.env)) return { disabled: true };
  const reason = (job: Agreed) => `The customer and technician agreed to cancel. ${CANCEL_REASONS[job.reason]}.`;
  try {
    return await runAgreedRefunds<Agreed>({
      due: (max, id) => extraWorkRpc<Agreed[]>(db, 'care_agreed_refunds', { p_limit: max, p_journey: id }),
      refundBooking: job => refundCarePayment(db, job.journey_id, job.technician_user_id, reason(job)),
      // Refunds already on their way first, then new ones.
      refundExtras: async job => {
        await refundAllExtraWork(db, job.journey_id, job.technician_user_id, null);
        await refundAllExtraWork(db, job.journey_id, job.technician_user_id, reason(job));
      },
      // Resend drops repeats for a day, so staff get at most one email a day per job.
      alert: job => alertStaff('agreed_refund_waiting', job.journey_id, job.offer_id),
    }, limit, journeyId);
  } catch {
    // The job stays cancelled and the next scheduled run sends the refund.
    console.error(JSON.stringify({ event: 'agreed_refunds_failed' }));
    return { failed: true };
  }
}
