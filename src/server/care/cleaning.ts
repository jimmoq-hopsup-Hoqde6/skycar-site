import 'server-only';
// Cleaning price lists (D-027, docs/CLEANING_PRICES.md): prices before a request, the customer's choice, free times,
// booking at once, and letting go of times nobody paid for.
import { PAY_WITHIN_MINUTES, cleaningPackage, cleaningScope, customerOffers, readCleaningChoice, readCleaningPlan, readPlanWeeks } from '@/domain/care/cleaning.mjs';
import { cleaningPlansOn, repeatCleaning, type Customer } from '@/server/care/cleaning-plans';
import { tellChosenTechnician } from '@/server/care/agree-time';
import { JourneyError, identifier } from '@/server/care/journey/http';
import { recordPaidCheckout } from '@/server/care/journey/payments';
import type { JourneyAccess } from '@/server/care/journey/repository';
import { featureEnabled } from '@/server/env';
import { expireCheckoutSession, retrieveCheckoutSession } from '@/server/payments/stripe';
import { paidCareCheckout } from '@/server/payments/stripe-core.mjs';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
export const cleaningPricesOn = () => featureEnabled('CARE') && featureEnabled('CLEANING_PRICES');

function failed(error: { code?: string; message: string }): never {
  throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
}
export const cleaningCustomer = (access: JourneyAccess): Customer => {
  if (!cleaningPricesOn() || access.source.service !== 'cleaning' || access.admin) throw new JourneyError('NOT_FOUND');
  return { p_journey: access.id, p_actor: access.actor, p_guest_key: access.guestKey };
};

export async function cleaningOffers(postcode: string, size: string) {
  const { data, error } = await createSupabaseTrustedServerClient().rpc('care_cleaning_offers', { p_postcode: postcode, p_size: size });
  if (error) throw new JourneyError('UNAVAILABLE');
  return customerOffers(data);
}

/** Saves the package, size and how often. `who` is the customer; the database checks it again. */
export async function saveCleaningChoice(db: Db, who: Customer, value: unknown) {
  let choice, weeks: number | null;
  try {
    const { every_weeks, ...rest } = value as Record<string, unknown>;
    weeks = readPlanWeeks(every_weeks); choice = readCleaningChoice(rest);
  } catch { throw new JourneyError('VALIDATION_FAILED'); }
  const { error } = await db.rpc('care_cleaning_choose', { ...who, p_package: choice.package, p_size: choice.size, p_scope: cleaningScope(choice.package, choice.size) });
  if (error) failed(error);
  if (cleaningPlansOn()) await repeatCleaning(db, who, cleaningPackage(choice.package)?.regular ? weeks : null);
}

export async function chooseCleaning(access: JourneyAccess, value: unknown) {
  await saveCleaningChoice(access.db, cleaningCustomer(access), value);
  await refreshCleaning(access);
}

/** Up-to-date prices and times whenever the customer looks. A failure leaves the quotes as they were. */
export async function refreshCleaning(access: Pick<JourneyAccess, 'db' | 'id'>) {
  const { error } = await access.db.rpc('care_cleaning_refresh', { p_journey: access.id });
  if (error) console.error(JSON.stringify({ event: 'cleaning_prices_refresh_failed', journey_id: access.id }));
}

export async function cleaningTimes(access: JourneyAccess, quote: unknown): Promise<string[]> {
  const { data, error } = await access.db.rpc('care_cleaning_times', { ...cleaningCustomer(access), p_quote: identifier(quote) });
  if (error) failed(error);
  return data;
}

export async function bookCleaning(access: JourneyAccess, key: string, body: Record<string, unknown>) {
  const { quote_id, starts_at, address } = body;
  if (typeof starts_at !== 'string' || !Number.isFinite(Date.parse(starts_at)) || typeof address !== 'string') throw new JourneyError('VALIDATION_FAILED');
  const { data, error } = await access.db.rpc('care_cleaning_book', { ...cleaningCustomer(access), p_key: key, p_quote: identifier(quote_id), p_starts: starts_at, p_address: address });
  if (error) failed(error);
  return data;
}

/** What the booking page needs: the package chosen, until when an unpaid time is held, and the regular cleaning plan. */
export async function cleaningSummary(access: Pick<JourneyAccess, 'db' | 'id'>) {
  const plans = cleaningPlansOn();
  const [choice, booking, listed, plan] = await Promise.all([
    access.db.from('care_cleaning_choices').select(plans ? 'package,size,every_weeks' : 'package,size').eq('request_id', access.id).maybeSingle(),
    access.db.from('care_cleaning_bookings').select('booked_at,closed_at').eq('journey_id', access.id).maybeSingle(),
    access.db.from('care_reviewed_quotes').select('id').eq('journey_id', access.id).eq('from_price_list', true).in('status', ['issued', 'selected']),
    plans ? access.db.rpc('care_cleaning_plan', { p_journey: access.id }) : null,
  ]);
  if (choice.error || booking.error || listed.error) return undefined;
  return {
    choice: choice.data as { package: string; size: string; every_weeks?: number | null } | null, booked: Boolean(booking.data), listed: listed.data.map(row => row.id as string),
    held_until: booking.data && !booking.data.closed_at ? new Date(Date.parse(booking.data.booked_at) + PAY_WITHIN_MINUTES * 60000).toISOString() : null,
    // An extra: without it the booking works as a single clean.
    ...(plans ? { plans: true, plan: plan?.error ? null : readCleaningPlan(plan?.data) } : {}),
  };
}

/**
 * Frees times held for an hour without payment. The checkout is closed at Stripe first, and the time is only let go once
 * Stripe says it can no longer be paid. If it was paid after all, the payment is recorded instead.
 * Runs even when price lists are switched off, so no booking is left behind.
 */
export async function releaseUnpaidCleaning(db: Db) {
  return await releaseUnpaid(db, 'care_cleaning_unpaid', 'care_cleaning_release', cleaningPricesOn()) + await releaseUnpaid(db, 'care_time_unpaid', 'care_time_release', true);
}

/** Cleaning booked from a price list, and any job booked by tapping a free time (D-056). */
async function releaseUnpaid(db: Db, list: string, release: string, expected: boolean) {
  const due = await db.rpc(list, { p_limit: 10 });
  // Before the database script has run there is nothing to do.
  if (due.error) { if (expected) console.error(JSON.stringify({ event: 'time_release_failed', list })); return 0; }
  let released = 0;
  for (const { journey_id, session_id } of due.data as { journey_id: string; session_id: string | null }[]) {
    try {
      if (session_id) {
        await expireCheckoutSession(session_id);
        const session = await retrieveCheckoutSession(session_id);
        const paid = paidCareCheckout(session);
        if (paid) { await recordPaidCheckout(db, paid); continue; }
        if (session.status !== 'expired') continue;
      }
      const { data, error } = await db.rpc(release, { p_journey: journey_id, p_session: session_id });
      if (error) throw new Error('RELEASE_FAILED');
      if (!data) continue;
      released++;
      // Without a time it's an ordinary chosen job again, so the technician can suggest one too.
      if (release === 'care_time_release') await tellChosenTechnician(db, journey_id, `${journey_id}-released`);
    } catch { console.error(JSON.stringify({ event: 'cleaning_release_failed', journey_id })); }
  }
  return released;
}
