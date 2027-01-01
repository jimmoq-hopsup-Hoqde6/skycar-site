import 'server-only';
// The customer and the technician they chose agree on the day and time, which confirms the booking (D-034).
// The database checks again who this is, whose turn it is and whether the time is free.
import { jobMinutes, readTimeCommand, readTimeView, SUGGEST_DAYS } from '@/domain/care/agree-time.mjs';
import { timesToOffer } from '@/domain/care/needed.mjs';
import { readNeededFor } from './needed';
import { readTechnicianCalendar } from '@/domain/technician/calendar.mjs';
import { emailCustomerNow, emailTechnicianNow, kickJourneyNotifications } from '@/server/notifications/run';
import { readSavedEstimate } from '@/server/quoting/job-estimates.mjs';
import type { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { commandBody, JourneyError } from './journey/http';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
type Person = { db: Db; id: string; role: 'customer' | 'technician'; actor: string | null; guestKey?: string | null; service: string };
const CLOSED = { open: false, offer: null, minutes: 180, suggestions: [] };

/** The technician's next free times. An extra: without them, both still pick a time themselves. */
async function suggestions(db: Db, id: string, expert: string, minutes: number) {
  const [needed, account, profile] = await Promise.all([
    readNeededFor(db, id),
    db.from('care_technician_accounts').select('user_id').eq('expert_id', expert).eq('active', true).maybeSingle(),
    db.from('care_experts').select('insurance_valid_until').eq('id', expert).maybeSingle(),
  ]);
  if (!account.data || !profile.data) return [];
  const { data, error } = await db.rpc('care_technician_calendar', { p_actor: account.data.user_id, p_days: SUGGEST_DAYS });
  if (error) return [];
  const now = Date.now(), lastDay: string = profile.data.insurance_valid_until, free = (wanted: Parameters<typeof timesToOffer>[1]['wanted']) => timesToOffer(readTechnicianCalendar(data), { minutes, now, lastDay, wanted });
  // Times that fit what the customer asked for. If none are left, the technician's next free ones.
  const wanted = needed && { ...needed, deadline: needed.rush?.active ? needed.rush.deadline : null };
  try { const fitting = free(wanted); return fitting.length ? fitting : free(null); } catch { return []; }
}

/** The caller has already checked that this person may open the booking. */
export async function readTime({ db, id, service }: Person) {
  const [journey, offer] = await Promise.all([
    db.from('care_journeys').select('state,starts_at,expert_id').eq('id', id).maybeSingle(),
    db.from('care_time_offers').select('id,by:offered_by,starts_at,ends_at').eq('journey_id', id).eq('status', 'open').maybeSingle(),
  ]);
  if (journey.error || offer.error) throw new JourneyError('UNAVAILABLE');
  const booking = journey.data;
  if (booking?.state !== 'booking_requested' || booking.starts_at || !booking.expert_id) return readTimeView(CLOSED);
  // A new time takes as long as the last one, unless the technician says otherwise.
  const minutes = offer.data ? (Date.parse(offer.data.ends_at) - Date.parse(offer.data.starts_at)) / 60_000 : jobMinutes(service, await readSavedEstimate(db, id));
  return readTimeView({ open: true, offer: offer.data, minutes, suggestions: await suggestions(db, id, booking.expert_id, minutes) });
}

export async function runTimeCommand(request: Request, person: Person) {
  let command;
  try { command = readTimeCommand(await commandBody(request)); }
  catch (error) { throw error instanceof JourneyError ? error : new JourneyError('VALIDATION_FAILED'); }
  const { db, id, role } = person;
  const who = { p_role: role, p_actor: person.actor, p_guest_key: person.guestKey ?? null, p_journey: id, p_id: command.id };
  if (command.action === 'book') {
    if (role !== 'customer') throw new JourneyError('FORBIDDEN');
    // The time is as long as the job takes, not as short as the page says. Once booked, the same tap sent again is only repeated.
    const now = await readTime(person);
    if (now.open && Date.parse(command.ends_at) - Date.parse(command.starts_at) !== now.minutes * 60_000) throw new JourneyError('SLOT_UNAVAILABLE');
    const { error } = await db.rpc('care_time_book', { p_actor: person.actor, p_guest_key: person.guestKey ?? null, p_journey: id, p_id: command.id, p_starts: command.starts_at, p_ends: command.ends_at });
    if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
    // Both hear about it once it is paid.
    return readTime(person);
  }
  const { data: changed, error } = command.action === 'offer'
    ? await db.rpc('care_time_offer', { ...who, p_starts: command.starts_at, p_ends: command.ends_at })
    : await db.rpc('care_time_accept', who);
  if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  if (changed && command.action === 'offer') {
    if (role === 'technician') emailCustomerNow(db, 'time_offered', id, command.id);
    else emailTechnicianNow(db, 'time_offered_technician', id, command.id);
  } else if (changed) {
    // The customer's confirmation email is in the queue. The technician only needs telling when the customer said yes.
    kickJourneyNotifications();
    if (role === 'customer') emailTechnicianNow(db, 'time_agreed_technician', id, command.id);
  }
  return readTime(person);
}

/** After a customer chose a quote. True when it has no time yet: the technician is told, and Skycar has nothing to confirm. */
export async function tellChosenTechnician(db: Db, id: string, key: string) {
  const { data } = await db.from('care_journeys').select('state,starts_at').eq('id', id).maybeSingle();
  if (data?.state !== 'booking_requested' || data.starts_at) return false;
  emailTechnicianNow(db, 'chosen_technician', id, key);
  return true;
}
