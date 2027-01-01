// The customer has chosen a technician and a price. Now the two agree on the day and time (D-034, docs/QUICK_QUOTES.md).
// Shared by the server and the pages. All times are Adelaide times.
const MINUTE = 60_000, HOUR = 60 * MINUTE, STEP = 30 * MINUTE;
/** A suggested time is never sooner than this, so both have a chance to see it. */
export const NOTICE_MS = 3 * HOUR;
export const SUGGEST_DAYS = 30, LAST_DAY_MS = 90 * 24 * HOUR;
/** When Skycar suggests work. A technician can still add an earlier or later time themselves. */
export const WORKDAY = Object.freeze({ starts: '08:00', ends: '18:00' });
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
 * Every free start on each of the technician's days, long enough for the job, on the half hour. Work starts at 8 am or later and is
 * done by 6 pm (D-057), also when their hours are longer. Only a day whose hours never allow that keeps its own early or late times.
 * @param {import('../technician/calendar.mjs').TechnicianCalendar} calendar
 * @param {{ minutes: number, now: number, lastDay: string, deadline?: string | null }} options
 * `lastDay` is the last day the insurance covers. `deadline` is the latest start of a 24-hour job, which may be early or late if nothing else fits.
 */
export function freeStarts(calendar, { minutes, now, lastDay, deadline = null }) {
  const length = minutes * MINUTE, latest = deadline ? Date.parse(deadline) : Infinity;
  /** @param {boolean} anyHour */
  const find = anyHour => calendar.days.filter(day => day.date <= lastDay).map(day => {
    const span = item => [adelaideInstant(day.date, item.starts), adelaideInstant(day.date, item.ends)];
    const known = ([from, to]) => from !== null && to !== null;
    const open = day.open.map(span).filter(known), taken = day.jobs.map(span).filter(known), [from, to] = span(WORKDAY);
    const starts = (first, last) => open.flatMap(([opens, closes]) => {
      const found = [];
      for (let at = Math.ceil(Math.max(opens, first) / STEP) * STEP; at + length <= Math.min(closes, last); at += STEP) found.push(at);
      return found;
    }).sort((a, b) => a - b);
    const usual = starts(from, to), fitting = anyHour || !usual.length ? starts(-Infinity, Infinity) : usual;
    return { date: day.date, starts: fitting.filter(at => at >= now + NOTICE_MS && at <= latest && !taken.some(([a, b]) => a < at + length && b > at)) };
  }).filter(day => day.starts.length);
  const days = find(false);
  return days.length || !deadline ? days : find(true);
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
