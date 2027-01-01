import 'server-only';
// Regular cleaning plans (D-042, docs/CLEANING_PLANS.md): how often, skip, stop, and the request for the next visit.
// Nothing here books or charges anything: the customer chooses the time and pays for each visit as usual.
import { createHmac } from 'node:crypto';
import { GuestError } from '@/domain/care/guest.mjs';
import { readCleaningPlan, readPlanWeeks } from '@/domain/care/cleaning.mjs';
import { saveCleaningChoice, cleaningCustomer } from '@/server/care/cleaning';
import { nextVisitKey, nextVisitPayload } from '@/server/care/cleaning-plan-key.mjs';
import { saveGarageIntake } from '@/server/care/garage-intake.mjs';
import { saveGuestIntake } from '@/server/care/guest-intake.mjs';
import { dispatchJobs } from '@/server/care/job-dispatch.mjs';
import { guestCookie } from '@/server/care/journey/access.mjs';
import { JourneyError } from '@/server/care/journey/http';
import type { JourneyAccess } from '@/server/care/journey/repository';
import { featureEnabled, getPublicEnvironment, requireSupabaseSecretConfig } from '@/server/env';
import { addOwnGuestBooking } from '@/server/garage/guest-bookings';
import { createSupabaseServerClient } from '@/server/supabase/server';

export type Customer = { p_journey: string; p_actor: string | null; p_guest_key: string | null };
export const cleaningPlansOn = () => featureEnabled('CARE') && featureEnabled('CLEANING_PRICES') && featureEnabled('CLEANING_PLANS');

// A phone without an account opens its booking with this cookie. It has to outlast the weeks between two visits.
const VISIT_DAYS = 100;
// Someone signed in opens it from their Garage instead, so a borrowed phone keeps nothing.
export function planCookie(access: Pick<JourneyAccess, 'guestKey' | 'id' | 'owner'>) {
  return access.guestKey && !access.owner ? guestCookie(requireSupabaseSecretConfig().secretKey, access.id, access.guestKey, getPublicEnvironment() !== 'demo', VISIT_DAYS) : null;
}

async function command(db: JourneyAccess['db'], who: Customer, action: string, weeks: number | null = null) {
  const { data, error } = await db.rpc('care_cleaning_plan_command', { ...who, p_action: action, p_weeks: weeks });
  if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return data;
}

/** Before booking: how often this clean should repeat, or null for once. */
export const repeatCleaning = (db: JourneyAccess['db'], who: Customer, weeks: number | null) => command(db, who, 'repeat', weeks);

const customer = (access: JourneyAccess) => {
  if (!cleaningPlansOn()) throw new JourneyError('NOT_FOUND');
  return cleaningCustomer(access);
};

export async function changePlan(access: JourneyAccess, action: unknown, value: unknown) {
  if (action !== 'start' && action !== 'skip' && action !== 'stop') throw new JourneyError('VALIDATION_FAILED');
  let weeks: number | null;
  try { weeks = readPlanWeeks(value); } catch { throw new JourneyError('VALIDATION_FAILED'); }
  return readCleaningPlan(await command(access.db, customer(access), action, weeks));
}

/** Sends the request for the next visit, with the last one's car, place and package, and returns it with its cookie. */
export async function openNextVisit(access: JourneyAccess, request: Request): Promise<{ id: string; cookie: string | null }> {
  const who = customer(access), { db } = access;
  const { data: source, error } = await db.rpc('care_cleaning_plan_source', who);
  if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  if (source.existing) return { id: source.existing, cookie: planCookie({ id: source.existing, guestKey: source.existing_key, owner: access.owner }) };
  const { secretKey } = requireSupabaseSecretConfig(), payload = nextVisitPayload(source);
  const key = nextVisitKey(secretKey, source.plan_id, source.visits, payload), guest = !source.vehicle_id;
  let id: string;
  try {
    if (guest) {
      const address = request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim();
      if (!address) throw new JourneyError('UNAVAILABLE');
      const fingerprint = createHmac('sha256', secretKey).update(address).digest('hex');
      ({ id } = await saveGuestIntake({ client: db, key, payload, fingerprint, photos: [] }));
      await addOwnGuestBooking(db, request.headers.get('cookie'), id);
    } else {
      ({ id } = await saveGarageIntake({ session: await createSupabaseServerClient(), client: db, actor: access.actor, key, vehicleId: source.vehicle_id, payload, photos: [] }));
    }
  } catch (caught) { throw caught instanceof GuestError ? new JourneyError(caught.code) : caught; }
  const next = { p_journey: id, p_actor: guest ? null : access.actor, p_guest_key: guest ? key : null };
  await saveCleaningChoice(db, next, { package: source.package, size: source.size });
  const tied = await db.rpc('care_cleaning_plan_opened', { p_plan: source.plan_id, p_request: id });
  if (tied.error) throw new JourneyError(tied.error.code === 'P0001' ? tied.error.message : 'UNAVAILABLE');
  // Prices and times are there when the page opens. If this fails, the schedule does it within ten minutes.
  try { await dispatchJobs({ db, id, limit: 1, listPrices: true }); } catch { console.error(JSON.stringify({ event: 'next_clean_not_sent_out', id })); }
  return { id, cookie: guest ? planCookie({ id, guestKey: key, owner: access.owner }) : null };
}
