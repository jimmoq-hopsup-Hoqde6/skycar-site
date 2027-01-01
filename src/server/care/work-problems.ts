import 'server-only';
import type { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { readProblemCommand, readProblemView } from '@/domain/care/work-problem.mjs';
import { fixVisits } from './fix-photos';
import { JourneyError, commandBody, identifier } from './journey/http';

type Database = ReturnType<typeof createSupabaseTrustedServerClient>;
type Who = { db: Database; id: string; actor: string | null; guestKey: string | null; role: 'technician' | 'customer' | 'staff' };

/** The caller has already checked that this person may open the job. */
export async function readWorkProblem({ db, id, role }: Pick<Who, 'db' | 'id' | 'role'>) {
  const [{ data, error }, confirmed, visits] = await Promise.all([
    db.from('care_work_problems').select('round,status,details,starts_at,ends_at,outcome,note').eq('journey_id', id).order('round', { ascending: false }).limit(2),
    // A guarantee or warranty claim: the technician may already have been paid (D-017).
    db.from('care_journey_events').select('id').eq('journey_id', id).in('type', ['completion_confirmed', 'completion_auto_confirmed']).limit(1),
    fixVisits(db, id, role === 'customer'),
  ]);
  if (error || confirmed.error) throw new JourneyError('UNAVAILABLE');
  const [newest] = data, open = newest && newest.status !== 'closed' ? newest : null, last = data.find(row => row.status === 'closed');
  return readProblemView({
    open: open && { round: open.round, status: open.status, details: open.details, starts_at: open.starts_at, ends_at: open.ends_at },
    last: last ? { outcome: last.outcome, note: last.note } : null,
    confirmed_before: confirmed.data.length > 0,
    visits,
  });
}

/** The database checks again who this is and what the job allows. */
export async function runProblemCommand(request: Request, { db, id, actor, guestKey, role }: Who) {
  const key = identifier(request.headers.get('idempotency-key'));
  const body = await commandBody(request);
  let command;
  try { command = readProblemCommand(body, role); } catch { throw new JourneyError('VALIDATION_FAILED'); }
  const { data, error } = await db.rpc('care_work_problem_command', { p_actor: actor, p_guest_key: guestKey, p_key: key, p_action: command.action, p_id: id, p_payload: command.payload });
  if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return { action: command.action, key, status: data?.status };
}
