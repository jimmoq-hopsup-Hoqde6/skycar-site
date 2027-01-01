import 'server-only';
import type { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { customerAnswer } from '@/domain/care/finish-job.mjs';
import { NO_MARK, type Mark } from '@/domain/technician/job-board.mjs';
import { workStartPaymentHeld } from '@/server/care/journey/payments';

type Job = { id: string; state: string; access: string };

/**
 * What sorts a technician's own jobs in their inbox. Only for jobs `care_technician_read` returned to them as chosen: someone who is
 * only asked for a price never learns whether a customer paid. An extra: a part that can't be read leaves the plain words.
 */
export async function jobMarks(db: ReturnType<typeof createSupabaseTrustedServerClient>, jobs: Job[]): Promise<Record<string, Mark>> {
  const own = jobs.filter(job => job.access === 'selected'), ids = own.map(job => job.id);
  if (!ids.length) return {};
  const [rush, times, reviews, fixes, trips, paid] = await Promise.all([
    db.from('care_rush_jobs').select('request_id,deadline').in('request_id', ids).eq('status', 'active'),
    db.from('care_time_offers').select('journey_id,offered_by').in('journey_id', ids).eq('status', 'open'),
    db.from('care_journeys').select('id,completion_review_state').in('id', ids),
    db.from('care_work_problems').select('journey_id,status,starts_at').in('journey_id', ids).neq('status', 'closed'),
    db.from('care_trips').select('journey_id,status').in('journey_id', ids),
    // The same rule as starting the work.
    Promise.all(own.filter(job => job.state === 'scheduled').map(async job => [job.id, await workStartPaymentHeld(db, job.id)] as const)),
  ]);
  if ([rush, times, reviews, fixes, trips].some(result => result.error)) console.error(JSON.stringify({ event: 'job_marks_incomplete' }));
  const payment = new Map(paid);
  return Object.fromEntries(ids.map(id => {
    const fix = fixes.data?.find(row => row.journey_id === id), held = payment.get(id);
    return [id, { ...NO_MARK, rush: rush.data?.find(row => row.request_id === id)?.deadline ?? null,
      paid: held === 'held' ? true : held === 'not_paid' ? false : null,
      trip: trips.error ? null : trips.data.find(row => row.journey_id === id)?.status ?? 'none',
      time_from: times.data?.find(row => row.journey_id === id)?.offered_by ?? null,
      answer: customerAnswer(reviews.data?.find(row => row.id === id)?.completion_review_state, null)?.answer ?? null,
      fix: fix?.status ?? null, fix_at: fix?.starts_at ?? null } satisfies Mark];
  }));
}
