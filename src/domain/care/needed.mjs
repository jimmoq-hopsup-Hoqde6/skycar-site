// When the customer needs the job: a window with an optional day, or the 24-hour service (D-047, docs/RUSH_SERVICE.md).
// Shared by the server and the pages. Days are Adelaide days.
import { adelaideWall, freeTimes } from './agree-time.mjs';

/** `RUSH_SERVICE=practice` offers the 24-hour service with Stripe's test keys only. `on` offers it to real customers.
 * @param {Record<string, string | undefined>} env */
export function rushOn(env) {
  return env.RUSH_SERVICE === 'on' || (env.RUSH_SERVICE === 'practice' && Boolean(env.STRIPE_SECRET_KEY?.startsWith('sk_test_')));
}

export const WINDOWS = Object.freeze({ week: 'In the next 7 days', fortnight: 'In the next 14 days', flexible: 'I’m flexible' });
/** The most times a technician offers with one price. */
export const MAX_TIMES = 3;
const WINDOW_DAYS = { week: 7, fortnight: 14, flexible: 90 };
const DAY_MS = 86_400_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** @param {string} day @param {number} days */
export const addDays = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
/** "Tue 12 Jan" @param {string} day */
export const dayText = day => new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(day)).replace(',', '');
/** The first and last day a customer can ask for. @param {string} window @param {number} now */
export function dayRange(window, now) {
  const today = adelaideWall(now).slice(0, 10);
  return { first: today, last: addDays(today, WINDOW_DAYS[window] ?? 90) };
}

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const day = value => typeof value === 'string' && DAY.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const instant = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const cents = value => Number.isInteger(value) && value > 0 && value <= 1_000_000;

/** What the request form sends. `extra_cents` is the extra the customer saw, so nobody agrees to one price and pays another.
 * @param {any} value @param {number} now
 * @returns {{ window: 'week' | 'fortnight' | 'flexible', day: string | null } | { window: 'rush', day: null, extra_cents: number }} */
export function readNeeded(value, now) {
  if (plain(value) && value.window === 'rush' && Object.keys(value).length === 2 && cents(value.extra_cents)) return { window: 'rush', day: null, extra_cents: value.extra_cents };
  if (plain(value) && Object.hasOwn(WINDOWS, value.window) && Object.keys(value).every(key => ['window', 'day'].includes(key))) {
    const { first, last } = dayRange(value.window, now), wanted = value.day ?? null;
    if (wanted === null || (day(wanted) && wanted >= first && wanted <= last)) return { window: value.window, day: wanted };
  }
  throw new Error('Unsupported timing');
}

/** @typedef {{ window: string, last_day: string | null, day: string | null, rush: { active: boolean, reason: string | null, deadline: string, extra_cents: number, refund: 'due' | 'done' | 'staff' | null } | null }} Needed */
/** What the booking page shows. Undefined when there is nothing to show, or the answer can't be read. @param {any} value @returns {Needed | undefined} */
export function readNeededView(value) {
  if (!plain(value) || !['week', 'fortnight', 'flexible', 'rush'].includes(value.window) || ![value.last_day, value.day].every(item => item === null || day(item))) return undefined;
  const r = value.rush;
  if (r !== null && (!plain(r) || typeof r.active !== 'boolean' || !instant(r.deadline) || !cents(r.extra_cents) || ![null, 'due', 'done', 'staff'].includes(r.refund))) return undefined;
  return value;
}

/** @typedef {import('./agree-time.mjs').Slot} Slot */
/** What a technician needs to offer times with their price. `times` are free in their calendar. `offered` went out with the price they sent.
 * @typedef {{ last_day: string | null, day: string | null, deadline: string | null, extra_cents: number, minutes: number, times: Slot[], offered: Slot[] }} Plan */
const slots = value => Array.isArray(value) && value.length <= MAX_TIMES && value.every(item => plain(item) && Object.keys(item).length === 2 && instant(item.starts_at) && instant(item.ends_at) && Date.parse(item.ends_at) > Date.parse(item.starts_at));
/** @param {any} value @returns {Plan} */
export function readPlan(value) {
  if (!plain(value) || Object.keys(value).sort().join() !== 'day,deadline,extra_cents,last_day,minutes,offered,times' || ![value.last_day, value.day].every(item => item === null || day(item))
    || (value.deadline !== null && !instant(value.deadline)) || !Number.isInteger(value.extra_cents) || value.extra_cents < 0 || !Number.isInteger(value.minutes) || value.minutes < 30 || value.minutes > 600
    || !slots(value.times) || !slots(value.offered)) throw new Error('Unsupported times');
  return value;
}

/** The times in a technician's command. @param {any} value @returns {Slot[]} */
export function readOfferedTimes(value) {
  if (!slots(value) || value.some(item => { const length = Date.parse(item.ends_at) - Date.parse(item.starts_at); return length < 1_800_000 || length > 36_000_000; })
    || new Set(value.map(item => Date.parse(item.starts_at))).size !== value.length) throw new Error('Unsupported times');
  return value;
}

/**
 * Free times that fit what the customer asked for: on the day they'd like best or as close to it as possible, otherwise the first ones.
 * @param {import('../technician/calendar.mjs').TechnicianCalendar} calendar
 * @param {{ minutes: number, now: number, lastDay: string, wanted?: { last_day: string | null, day: string | null, deadline: string | null } | null, count?: number }} options
 */
export function timesToOffer(calendar, { minutes, now, lastDay, wanted = null, count = MAX_TIMES }) {
  const until = [lastDay, wanted?.last_day].filter(Boolean).sort()[0];
  const free = freeTimes(calendar, { minutes, now, lastDay: until, count: calendar.days.length })
    .filter(item => !wanted?.deadline || Date.parse(item.starts_at) <= Date.parse(wanted.deadline));
  const best = wanted?.day;
  const away = item => Math.abs(Date.parse(adelaideWall(Date.parse(item.starts_at)).slice(0, 10)) - Date.parse(best));
  return (best ? [...free].sort((a, b) => away(a) - away(b)) : free).slice(0, count).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
}

/** How far a technician is from being a top technician. @param {any} value
 * @returns {{ top: boolean, jobs: number, ratings: number, average: number | null, need_jobs: number, need_ratings: number, need_average: number }} */
export function readTopProgress(value) {
  const counts = ['jobs', 'ratings', 'need_jobs', 'need_ratings'];
  if (!plain(value) || typeof value.top !== 'boolean' || counts.some(key => !Number.isInteger(value[key]) || value[key] < 0) || !Number.isFinite(value.need_average) || (value.average !== null && !Number.isFinite(value.average)))
    throw new Error('Unsupported top technician progress');
  return value;
}
