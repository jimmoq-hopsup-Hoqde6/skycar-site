import 'server-only';
// Whether a technician has answered a customer who is on another page (docs/REPLIES.md). Small and read-only: open pages ask it often.
import { findReplies, readReplies } from '@/domain/care/replies.mjs';
import { featureEnabled } from '@/server/env';
import type { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { JourneyError } from './journey/http';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
type Job = { id: string; created_at: string };
const WEEK_MS = 7 * 86_400_000;
export const NO_REPLIES = { signed_in: false, waiting: false, replies: [] };

/** A time held for an hour isn't an appointment until it's paid (D-056). An extra, so a failed check only leaves the usual words. */
async function unpaid(db: Db, id: string) {
  const { data, error } = await db.rpc('care_time_held_until', { p_journey: id });
  return !error && data !== null;
}

/** The caller has already checked that these jobs belong to this person. */
export async function repliesFor(db: Db, jobs: Job[], signedIn: boolean) {
  if (!jobs.length) return readReplies({ ...NO_REPLIES, signed_in: signedIn });
  const ids = jobs.map(job => job.id), since = new Date(Date.now() - WEEK_MS).toISOString(), nothing = Promise.resolve({ data: [], error: null });
  const chat = featureEnabled('CHAT');
  const [journeys, quotes, messages, read, times, paid] = await Promise.all([
    db.from('care_journeys').select('id,state,expert_id,starts_at,updated_at').in('id', ids),
    // Prices from a technician's list are there at once. Nobody has answered yet.
    db.from('care_reviewed_quotes').select('id,journey_id,expert_id,expert_name,created_at,expires_at,starts_at').in('journey_id', ids).eq('status', 'issued').eq('from_price_list', false).order('created_at', { ascending: false }).limit(100),
    chat ? db.from('care_messages').select('id,journey_id,expert_id,created_at').in('journey_id', ids).eq('sender', 'technician').gte('created_at', since).order('created_at', { ascending: false }).limit(200) : nothing,
    chat ? db.from('care_message_readers').select('journey_id,expert_id,read_id').in('journey_id', ids).eq('reader', 'customer') : nothing,
    db.from('care_time_offers').select('id,journey_id,expert_id,offered_by,status,starts_at,created_at').in('journey_id', ids).in('status', ['open', 'accepted']),
    // An extra: a booking paid by someone else is also shown on the booking itself.
    db.from('care_payer_links').select('id,journey_id,payer_name,paid_at').in('journey_id', ids).gte('paid_at', since),
  ]);
  if ([journeys, quotes, messages, read, times].some(result => result.error)) throw new JourneyError('UNAVAILABLE');
  const experts = [...new Set([...messages.data!, ...times.data!].map(item => item.expert_id as string))];
  const known = experts.length ? await db.from('care_experts').select('id,business_name').in('id', experts) : { data: [], error: null };
  if (known.error) throw new JourneyError('UNAVAILABLE');
  const names = Object.fromEntries(known.data!.map(item => [item.id, item.business_name]));
  // A phone that sent a request without an account shows where it stands. One that was only just sent has no booking row yet.
  const state = signedIn ? {} : { state: journeys.data![0]?.state ?? 'review', ...(journeys.data![0]?.state === 'scheduled' && await unpaid(db, ids[0]) ? { pay: true } : {}) };
  return readReplies({ ...state, signed_in: signedIn, ...findReplies({ jobs, journeys: journeys.data!, quotes: quotes.data!, messages: messages.data!, read: read.data!, times: times.data!, names, paid: paid.data ?? [] }, Date.now()) });
}
