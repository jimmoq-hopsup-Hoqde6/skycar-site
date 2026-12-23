import { GoogleError } from './calendar-client.mjs';
import { openToken } from './settings.mjs';

const HORIZON_DAYS = 60;
const AT_ONCE = 5;
const eventId = job => `${job.kind === 'fix' ? 'f' : 'b'}${job.id.replaceAll('-', '')}`;

/** No customer name, phone, address or photos: those stay in Skycar, behind the link. */
export function jobEvent(job, appOrigin) {
  const what = job.kind === 'fix' ? 'fix visit' : job.service === 'cleaning' ? 'cleaning' : 'repair';
  return {
    id: eventId(job), summary: `Skycar ${what}${job.postcode ? ` (${job.postcode})` : ''}`,
    description: `Open the job in Skycar for the details: ${appOrigin}/technician/jobs/${job.id}`,
    start: { dateTime: job.starts_at, timeZone: 'Australia/Adelaide' }, end: { dateTime: job.ends_at, timeZone: 'Australia/Adelaide' },
  };
}

async function syncOne({ db, row, google, practice, appOrigin, env, now }) {
  const save = async fields => {
    const { error } = await db.rpc('care_google_calendar_save', { p_connection: row.connection, p_status: 'connected', p_calendar_id: null, p_new_calendar: false, p_busy: null, p_jobs: [], ...fields });
    if (error) throw new Error('SAVE_FAILED');
  };
  const result = {};
  let failure = null;
  try {
    if (!(row.practice ? practice : google)) throw new GoogleError('Google Calendar is off');
    const calendar = row.practice ? await practice.open() : await google.open(openToken(row.token, row.user_id, env));
    // Busy times first: they are what stops a double booking.
    result.p_busy = await calendar.busy(now.toISOString(), new Date(now.getTime() + HORIZON_DAYS * 864e5).toISOString());
    let id = row.calendar_id, jobs = row.jobs;
    const done = [];
    const write = async job => {
      if (job.action === 'remove') await calendar.removeEvent(id, eventId(job));
      else await calendar.putEvent(id, jobEvent(job, appOrigin), job.known);
      done.push(job);
    };
    result.p_jobs = done;
    if (jobs.some(job => job.action === 'put') && !id) result.p_calendar_id = id = await calendar.createCalendar();
    try { for (const job of jobs) if (id) await write(job); } catch (error) {
      if (error.status !== 404) throw error;
      // The technician deleted the Skycar calendar. Start a new one; jobs added earlier follow at the next check.
      done.length = 0;
      result.p_calendar_id = id = await calendar.createCalendar(); result.p_new_calendar = true;
      for (const job of jobs.filter(item => item.action === 'put')) await write({ ...job, known: false });
    }
  } catch (error) { failure = error; }
  await save({ ...result, p_status: failure?.reconnect ? 'reconnect' : 'connected' });
  if (failure) throw failure;
}

/** Checks calendars that are due, or one technician's own now. Never throws; never logs who or what.
 * @param {{ db: any, google?: any, practice?: any, appOrigin: string, actor?: string | null, limit?: number, env?: Record<string, string | undefined>, now?: Date }} options */
export async function syncCalendars({ db, google = null, practice = null, appOrigin, actor = null, limit = 50, env = process.env, now = new Date() }) {
  const summary = { checked: 0, failed: 0 };
  try {
    const { data, error } = await db.rpc('care_google_calendar_claim', { p_limit: limit, p_actor: actor });
    if (error || !Array.isArray(data)) throw new Error('CLAIM_FAILED');
    const waiting = [...data];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let row = waiting.shift(); row; row = waiting.shift()) {
        try { await syncOne({ db, row, google, practice, appOrigin, env, now }); summary.checked++; }
        catch (failure) { summary.failed++; console.warn(JSON.stringify({ event: 'google_calendar_check_failed', status: failure?.status ?? null, reconnect: failure?.reconnect === true })); }
      }
    }));
  } catch { summary.failed++; console.error(JSON.stringify({ event: 'google_calendar_sweep_failed' })); }
  return summary;
}
