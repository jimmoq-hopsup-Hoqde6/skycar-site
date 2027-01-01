import 'server-only';
// When the customer needs the job, and the 24-hour service (D-047). The database keeps the rules and the amounts.
import { rushOn, timesToOffer, type readNeeded, type Needed, type Plan } from '@/domain/care/needed.mjs';
import { jobMinutes, SUGGEST_DAYS, type Slot } from '@/domain/care/agree-time.mjs';
import { GuestError } from '@/domain/care/guest.mjs';
import { levelsOn } from '@/domain/technician/levels.mjs';
import { readTechnicianCalendar } from '@/domain/technician/calendar.mjs';
import { alertStaff } from '@/server/notifications/run';
import { createRushRefund, listRefunds } from '@/server/payments/stripe';
import { isDefinitiveStripeFailure } from '@/server/care/refund-flow.mjs';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { recordStripeRefunds } from './journey/payments';
import { runRushRefunds } from './rush-refunds.mjs';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
export type RushOffer = { extra_cents: number; hours: number };
const withGst = (cents: number) => cents + Math.floor((cents * 10 + 50) / 100);
const failed = (event: string, id?: string) => console.error(JSON.stringify({ event, ...(id ? { id } : {}) }));

/** What the 24-hour service costs the customer on top. Null while it is switched off or can't be read: it is then not offered. */
export async function rushOffer(): Promise<RushOffer | null> {
  if (!rushOn(process.env)) return null;
  try {
    const { data, error } = await createSupabaseTrustedServerClient().from('care_rush_settings').select('technician_cents,hours').maybeSingle();
    if (error || !data) throw new Error('RUSH_SETTINGS');
    return { extra_cents: withGst(data.technician_cents), hours: data.hours };
  } catch { failed('rush_settings_not_read'); return null; }
}

/** Before the request is saved: the customer must have seen today's extra. */
export async function checkRush(needed: ReturnType<typeof readNeeded> | undefined) {
  if (needed?.window === 'rush' && (await rushOffer())?.extra_cents !== needed.extra_cents) throw new GuestError('RUSH_CHANGED');
}

/** Saved with the request, before its photos and before anyone is asked. A failure makes the phone send the request again with the same key. */
export async function saveNeeded(db: Db, id: string, needed: ReturnType<typeof readNeeded> | undefined) {
  if (!needed) return;
  const save = (day: string | null) => db.rpc('care_request_days_save', { p_id: id, p_window: needed.window, p_day: day });
  let { error } = await save(needed.day);
  // Midnight passed while it was being sent: the window counts, the day is left out.
  if (error?.message === 'VALIDATION_FAILED' && needed.day) ({ error } = await save(null));
  if (error) throw new GuestError('UNAVAILABLE');
}

type DaysRow = { request_id: string; time_window: string; last_day: string | null; preferred_day: string | null };
type RushRow = { request_id: string; technician_cents: number; gst_cents: number; deadline: string; status: string; ended_reason: string | null; refund_status: 'due' | 'done' | 'staff' | null };
async function rows(db: Db, ids: string[]) {
  const [days, rush] = await Promise.all([
    db.from('care_request_days').select('request_id,time_window,last_day,preferred_day').in('request_id', ids),
    db.from('care_rush_jobs').select('request_id,technician_cents,gst_cents,deadline,status,ended_reason,refund_status').in('request_id', ids),
  ]);
  if (days.error || rush.error) { failed('needed_not_read'); return { days: [], rush: [] }; }
  return { days: days.data as DaysRow[], rush: rush.data as RushRow[] };
}

/** For the customer's booking page. An extra: the page opens without it. */
export async function readNeededFor(db: Db, id: string): Promise<Needed | null> {
  const found = await rows(db, [id]), days = found.days[0], rush = found.rush[0];
  return days ? { window: days.time_window, last_day: days.last_day, day: days.preferred_day,
    rush: rush ? { active: rush.status === 'active', reason: rush.ended_reason, deadline: rush.deadline, extra_cents: rush.technician_cents + rush.gst_cents, refund: rush.refund_status } : null } : null;
}

/** The extra is over when the 24 hours are, so a price never shows it after that. */
export async function settleRush(db: Db, id: string, paying = false) {
  const { data, error } = await db.rpc('care_rush_settle', { p_id: id, p_paying: paying });
  if (error) throw new Error('RUSH_NOT_SETTLED');
  return data === true;
}

/** The times offered with these prices that can still be booked, by price. */
export async function openTimes(db: Db, quotes: string[]) {
  const times = new Map<string, Slot[]>();
  if (!quotes.length) return times;
  const { data, error } = await db.rpc('care_open_quote_times', { p_quotes: quotes });
  if (error) { failed('offered_times_not_read'); return times; }
  for (const { quote_id, starts_at, ends_at } of (data ?? []) as ({ quote_id: string } & Slot)[]) times.set(quote_id, [...(times.get(quote_id) ?? []), { starts_at, ends_at }]);
  return times;
}

/** Which of these are top technicians, by their finished jobs and ratings. Only shown with the 24-hour service. */
export async function topTechnicians(db: Db, experts: string[]) {
  if (!rushOn(process.env) || !experts.length) return new Set<string>();
  const { data, error } = await db.rpc('care_top_technicians', { p_experts: [...new Set(experts)] });
  return new Set<string>(error ? [] : (data ?? []) as string[]);
}

/** How far a technician is from being a top technician. Null while it is switched off. */
export async function topProgress(db: Db, expert: string) {
  // The level card says it instead (docs/TECHNICIAN_LEVELS.md).
  if (!rushOn(process.env) || levelsOn(process.env)) return null;
  const [rules, profile, top] = await Promise.all([
    db.from('care_rush_settings').select('top_jobs,top_ratings,top_average,top_minutes').maybeSingle(),
    db.rpc('care_technician_profiles', { p_experts: [expert] }), topTechnicians(db, [expert])]);
  const own = profile.data?.[expert];
  if (rules.error || !rules.data || profile.error || !own) return null;
  return { top: top.has(expert), jobs: own.jobs_completed as number, ratings: own.rating_count as number, average: own.rating_average as number | null,
    need_jobs: rules.data.top_jobs as number, need_ratings: rules.data.top_ratings as number, need_average: Number(rules.data.top_average) };
}

type Asked = { id: string; service: string; estimate: Parameters<typeof jobMinutes>[1]; quote?: string };
/** When each customer needs it and which of the technician's free times fit. An extra: without it, the price goes out on its own. */
export async function jobPlans(db: Db, actor: string, insuredUntil: string, jobs: Asked[]) {
  const plans = new Map<string, Plan>();
  if (!jobs.length) return plans;
  const [found, calendar, offered] = await Promise.all([rows(db, jobs.map(job => job.id)),
    db.rpc('care_technician_calendar', { p_actor: actor, p_days: SUGGEST_DAYS }), openTimes(db, jobs.flatMap(job => job.quote ? [job.quote] : []))]);
  let free: ReturnType<typeof readTechnicianCalendar> | null = null;
  try { if (!calendar.error) free = readTechnicianCalendar(calendar.data); } catch { failed('technician_calendar_not_read'); }
  const now = Date.now();
  for (const job of jobs) {
    const days = found.days.find(row => row.request_id === job.id), rush = found.rush.find(row => row.request_id === job.id && row.status === 'active' && Date.parse(row.deadline) > now);
    const wanted = { last_day: days?.last_day ?? null, day: days?.preferred_day ?? null, deadline: rush?.deadline ?? null }, minutes = jobMinutes(job.service, job.estimate);
    plans.set(job.id, { ...wanted, extra_cents: rush?.technician_cents ?? 0, minutes,
      times: free ? timesToOffer(free, { minutes, now, lastDay: insuredUntil, wanted }) : [], offered: (job.quote && offered.get(job.quote)) || [] });
  }
  return plans;
}

type DueRefund = { journey_id: string; payment_id: string; payment_intent: string; amount_cents: number };
/** Sends back the extra of paid jobs that didn't start in time. Safe to repeat: Stripe never sends the same one twice. */
export async function refundRush(db: Db, journeyId: string | null = null, limit = 25) {
  try {
    return await runRushRefunds<DueRefund>({
      due: async () => { const { data, error } = await db.rpc('care_rush_refunds', { p_limit: limit, p_journey: journeyId }); if (error) throw new Error('RUSH_REFUNDS_FAILED'); return data; },
      list: listRefunds,
      create: row => createRushRefund({ paymentId: row.payment_id, journeyId: row.journey_id, paymentIntent: row.payment_intent, amountCents: row.amount_cents }),
      record: paymentIntent => recordStripeRefunds(db, paymentIntent),
      save: async (id, refund, outcome) => { const { error } = await db.rpc('care_rush_refund_save', { p_journey: id, p_refund: refund, p_outcome: outcome }); if (error) throw new Error('RUSH_REFUND_NOT_SAVED'); },
      refused: isDefinitiveStripeFailure,
      alert: id => alertStaff('rush_refund_to_send', id, 'rush-refund'),
    });
  } catch { failed('rush_refunds_failed'); return { failed: true }; }
}
