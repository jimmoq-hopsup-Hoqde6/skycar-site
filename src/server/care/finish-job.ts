import 'server-only';
// Jobs the customer didn't answer by the end of the next day finish by themselves, and the technician is paid (D-020, D-063).
import { autoFinishOn } from '@/domain/care/finish-job.mjs';
import type { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { releaseExtraWorkPayouts } from './extra-work-payments';
import { releaseCarePayout } from './payouts';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;

/** When this finished job finishes by itself, or null when it doesn't. Jobs over two days late stay open (see the migration). */
export async function finishDeadline(db: Db, journeyId: string): Promise<string | null> {
  if (!autoFinishOn(process.env)) return null;
  const { data } = await db.from('care_finish_deadlines').select('due_at').eq('journey_id', journeyId)
    .gt('due_at', new Date(Date.now() - 2 * 86400000).toISOString()).maybeSingle();
  return data?.due_at ?? null;
}

/** Pays the technician once a job is finished. A failure leaves the payout for staff to retry and never undoes the finish. */
export async function payFinishedJob(db: Db, journeyId: string) {
  try { await releaseCarePayout(db, journeyId); await releaseExtraWorkPayouts(db, journeyId); }
  catch { console.error(JSON.stringify({ event: 'care_payout_pending', journey_id: journeyId })); }
}

export async function finishUnansweredJobs(db: Db, limit = 25) {
  if (!autoFinishOn(process.env)) return { disabled: true };
  const due = await db.rpc('care_unanswered_jobs', { p_limit: limit });
  if (due.error) { console.error(JSON.stringify({ event: 'finish_unanswered_failed' })); return { failed: true }; }
  let finished = 0;
  for (const id of due.data as string[]) {
    // The database checks again, so an answer or a refund that arrives now wins.
    const result = await db.rpc('care_finish_unanswered', { p_id: id });
    if (result.error) { console.error(JSON.stringify({ event: 'finish_unanswered_failed', journey_id: id })); continue; }
    if (result.data !== true) continue;
    finished++;
    await payFinishedJob(db, id);
  }
  return { finished };
}
