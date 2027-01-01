import 'server-only';
import type { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { readTripCommand, readTripView } from '@/domain/care/trip.mjs';
import { JourneyError, commandBody, identifier } from './journey/http';
import { workStartPaymentHeld } from './journey/payments';

type Job = { db: ReturnType<typeof createSupabaseTrustedServerClient>; id: string };

/** The caller has already checked that this person may open the job. A trip only matters until work starts. */
export async function readTrip({ db, id }: Job) {
  const [journey, trip] = await Promise.all([
    db.from('care_journeys').select('state').eq('id', id).maybeSingle(),
    db.from('care_trips').select('status,set_off_at,expected_at,arrived_at').eq('journey_id', id).maybeSingle(),
  ]);
  if (journey.error || trip.error) throw new JourneyError('UNAVAILABLE');
  const state = journey.data?.state ?? 'review';
  return readTripView({ state, trip: state === 'scheduled' ? trip.data : null });
}

/** The technician on the job also learns whether it is paid, so nobody drives to a job they can't start. */
export async function readTechnicianTrip(job: Job) {
  const [view, payment, other] = await Promise.all([readTrip(job), workStartPaymentHeld(job.db, job.id), otherNextJob(job)]);
  if (payment === 'unavailable') throw new JourneyError('UNAVAILABLE');
  return { ...view, paid: payment === 'held', other };
}

/** Only one job is the next one. Which is it now, if it isn't this one? */
async function otherNextJob({ db, id }: Job) {
  const own = await db.from('care_journeys').select('expert_id').eq('id', id).maybeSingle();
  if (own.error) throw new JourneyError('UNAVAILABLE');
  if (!own.data?.expert_id) return null;
  const jobs = await db.from('care_journeys').select('id,starts_at').eq('expert_id', own.data.expert_id).eq('state', 'scheduled').neq('id', id).order('starts_at').limit(100);
  if (jobs.error) throw new JourneyError('UNAVAILABLE');
  if (!jobs.data.length) return null;
  const trips = await db.from('care_trips').select('journey_id').in('journey_id', jobs.data.map(other => other.id)).in('status', ['driving', 'arrived']).limit(1);
  if (trips.error) throw new JourneyError('UNAVAILABLE');
  return jobs.data.find(other => other.id === trips.data[0]?.journey_id) ?? null;
}

/** For the technician's schedule: how far along each booked job is. Undefined when it can't be read, as it is only an extra. */
export async function listTrips(db: Job['db'], ids: string[]) {
  if (!ids.length) return {};
  const { data, error } = await db.from('care_trips').select('journey_id,status').in('journey_id', ids);
  return error ? undefined : Object.fromEntries(data.map(trip => [trip.journey_id, trip.status])) as Record<string, 'driving' | 'paused' | 'arrived'>;
}

/** The database checks again who this is and what the job allows. */
export async function runTripCommand(request: Request, { db, id, actor }: Job & { actor: string }) {
  const key = identifier(request.headers.get('idempotency-key'));
  const body = await commandBody(request);
  let command;
  try { command = readTripCommand(body); } catch { throw new JourneyError('VALIDATION_FAILED'); }
  if (command.action === 'set_off') {
    const payment = await workStartPaymentHeld(db, id);
    if (payment !== 'held') throw new JourneyError(payment === 'not_paid' ? 'PAYMENT_REQUIRED' : 'UNAVAILABLE');
  }
  const { data, error } = await db.rpc('care_trip_command', { p_actor: actor, p_key: key, p_action: command.action, p_id: id, p_payload: command.payload });
  if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return { action: command.action, status: data?.status };
}
