import 'server-only';
import { reserveOn } from '@/domain/technician/reserve.mjs';
import { technicianFault } from './http.mjs';
import { sessionAccess } from './repository';

const KINDS = ['booked', 'started', 'done'];
const MAX_SENT = 50;
type WeekJob = { journey_id: string; kind: string; starts_at: string };
type JobPay = { journey_id: string; pay_cents: number | null; paid: string };

/** The technician's own jobs with what each one pays: the calendar's sums (20270214090000) for every week at once.
 * No customer name, phone or street. The suburb is left out once the job is finished (D-063). */
export async function readTechnicianPay() {
  const { db, actor } = await sessionAccess();
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await db.rpc(name, args);
    if (result.error) throw technicianFault(result.error.code === 'P0001' ? result.error.message : 'UNAVAILABLE');
    return result.data;
  };
  const p_reserve = reserveOn(process.env), own = await call('care_technician_read', { p_actor: actor, p_id: null });
  const p_expert = own.profile.expert_id as string;
  const [times, terms] = await Promise.all([call('care_technician_week_jobs', { p_expert }), call('care_technician_pay_terms', { p_expert, p_reserve })]);
  const jobs = (times as WeekJob[]).filter(job => KINDS.includes(job.kind)), ids = jobs.map(job => job.journey_id);
  const upcoming = jobs.filter(job => job.kind !== 'done').map(job => job.journey_id);
  const [pay, places] = ids.length ? await Promise.all([
    call('care_technician_job_pay', { p_expert, p_journeys: ids, p_reserve }),
    upcoming.length ? db.from('care_journeys').select('id,suburb:customer_details->>suburb').in('id', upcoming) : { data: [], error: null },
  ]) : [[], { data: [], error: null }];
  if (places.error) throw technicianFault('UNAVAILABLE');
  const paid = new Map((pay as JobPay[]).map(row => [row.journey_id, row]));
  const cars = new Map((own.jobs as { id: string; vehicle: string }[]).map(job => [job.id, job.vehicle]));
  const suburbs = new Map((places.data as { id: string; suburb: string | null }[]).map(row => [row.id, row.suburb?.trim() || null]));
  const rows = jobs.flatMap(job => {
    const row = paid.get(job.journey_id);
    return !row || row.pay_cents === null ? [] : [{ id: job.journey_id, kind: job.kind, vehicle: cars.get(job.journey_id) ?? null, place: suburbs.get(job.journey_id) ?? null,
      starts_at: job.starts_at, pay_cents: Number(row.pay_cents), paid: row.paid }];
  }).sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at));
  let sent = 0;
  return { account: actor, data: { ...terms.terms, jobs: rows.filter(row => row.paid !== 'sent' || ++sent <= MAX_SENT) } };
}
