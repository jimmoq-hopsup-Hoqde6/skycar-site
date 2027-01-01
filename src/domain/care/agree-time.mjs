// The customer has chosen a technician and a price. Now the two agree on the day and time (D-034, docs/QUICK_QUOTES.md).
// Shared by the server and the pages. All times are Adelaide times.
const MINUTE = 60_000, HOUR = 60 * MINUTE, STEP = 30 * MINUTE;
/** A suggested time is never sooner than this, so both have a chance to see it. */
export const NOTICE_MS = 3 * HOUR;
export const SUGGESTED_TIMES = 3, SUGGEST_DAYS = 30, LAST_DAY_MS = 90 * 24 * HOUR;
/** What a job can take, in minutes. The database allows 30 minutes to 10 hours. */
export const JOB_LENGTHS = [60, 90, 120, 180, 240, 300, 360, 420, 480, 600];

/** Minutes to keep free: three hours for one repaired area, one more for each further area, at most eight. Two for cleaning. */
export function jobMinutes(service, estimate) {
  return service === 'cleaning' ? 120 : 60 * Math.min(8, 2 + Math.max(1, estimate?.lines.length ?? 1));
}

const zone = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** The Adelaide date and time of an instant, such as "2027-01-12T09:30". @param {number} at */
export function adelaideWall(at) {
  const part = Object.fromEntries(zone.formatToParts(at).map(item => [item.type, item.value]));
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}`;
}
/** The instant of an Adelaide date and time, or null for a time the clocks skip. 24:00 is the end of the day. @param {string} date @param {string} time */
export function adelaideInstant(date, time) {
  const wall = Date.parse(`${date}T00:00:00Z`) + (Number(time.slice(0, 2)) * 60 + Number(time.slice(3))) * MINUTE;
  if (!Number.isFinite(wall)) return null;
  const expected = new Date(wall).toISOString().slice(0, 16);
  for (const offset of [630, 570]) { const at = wall - offset * MINUTE; if (adelaideWall(at) === expected) return at; }
  return null;
}

/** @typedef {{ starts_at: string, ends_at: string }} Slot */
/** @param {number} from @param {number} minutes @returns {Slot} */
export const slot = (from, minutes) => ({ starts_at: new Date(from).toISOString(), ends_at: new Date(from + minutes * MINUTE).toISOString() });

/**
 * The first free time on each of the technician's next free days, long enough for the job, on the half hour.
 * @param {import('../technician/calendar.mjs').TechnicianCalendar} calendar
 * @param {{ minutes: number, now: number, lastDay: string, count?: number }} options `lastDay` is the last day the insurance covers.
 */
export function freeTimes(calendar, { minutes, now, lastDay, count = SUGGESTED_TIMES }) {
  const length = minutes * MINUTE, found = [];
  for (const day of calendar.days) {
    if (day.date > lastDay || found.length === count) break;
    const span = item => [adelaideInstant(day.date, item.starts), adelaideInstant(day.date, item.ends)];
    const taken = day.jobs.map(span).filter(([from, to]) => from !== null && to !== null).sort((a, b) => a[0] - b[0]);
    for (const open of [...day.open].sort((a, b) => a.starts.localeCompare(b.starts))) {
      const [opens, closes] = span(open);
      if (opens === null || closes === null) continue;
      let at = Math.ceil(Math.max(opens, now + NOTICE_MS) / STEP) * STEP;
      for (const [from, to] of taken) if (from < at + length && to > at) at = Math.ceil(to / STEP) * STEP;
      if (at + length <= closes) { found.push(slot(at, minutes)); break; }
    }
  }
  return found;
}

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const exact = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join() === [...keys].sort().join();
const instant = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value) && Number.isFinite(Date.parse(value));
const slotOk = value => instant(value.starts_at) && instant(value.ends_at) && Date.parse(value.ends_at) > Date.parse(value.starts_at);

/** `book`: the customer takes one of the free times, without waiting for a yes (D-056). */
/** @param {any} value @returns {({ action: 'offer' | 'book', id: string } & Slot) | { action: 'accept', id: string }} */
export function readTimeCommand(value) {
  if (value?.action === 'accept' && exact(value, ['action', 'id']) && uuid(value.id)) return { action: 'accept', id: value.id.toLowerCase() };
  if ((value?.action === 'offer' || value?.action === 'book') && exact(value, ['action', 'id', 'starts_at', 'ends_at']) && uuid(value.id) && slotOk(value)) {
    const length = Date.parse(value.ends_at) - Date.parse(value.starts_at);
    if (length >= 30 * MINUTE && length <= 10 * HOUR) return { action: value.action, id: value.id.toLowerCase(), starts_at: value.starts_at, ends_at: value.ends_at };
  }
  throw new Error('Unsupported time command');
}

/**
 * `open`: the two still have to agree. `offer`: the time waiting for an answer. `minutes`: how long the job takes.
 * `suggestions`: the technician's next free times.
 * @param {any} value
 * @returns {{ open: boolean, offer: ({ id: string, by: 'customer' | 'technician' } & Slot) | null, minutes: number, suggestions: Slot[] }}
 */
export function readTimeView(value) {
  if (!exact(value, ['open', 'offer', 'minutes', 'suggestions']) || typeof value.open !== 'boolean' || !Number.isInteger(value.minutes) || value.minutes < 30 || value.minutes > 600
    || !Array.isArray(value.suggestions) || value.suggestions.some(item => !exact(item, ['starts_at', 'ends_at']) || !slotOk(item))
    || (value.offer !== null && (!exact(value.offer, ['id', 'by', 'starts_at', 'ends_at']) || !uuid(value.offer.id) || !['customer', 'technician'].includes(value.offer.by) || !slotOk(value.offer))))
    throw new Error('Unsupported time view');
  return value;
}
