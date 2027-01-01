// How the app writes a time: "Mon 28 Dec, 9:39 pm", always in Adelaide, where the work is.
const ZONE = 'Australia/Adelaide';
const make = options => new Intl.DateTimeFormat('en-AU', { timeZone: ZONE, ...options });
const dayFormat = make({ weekday: 'short', day: 'numeric', month: 'short' });
const yearFormat = make({ year: 'numeric' });
const clockFormat = make({ hour: 'numeric', minute: '2-digit', hour12: true });
const offsetFormat = make({ timeZoneName: 'longOffset' });
const HOUR = 3600000, FAR = 300 * 24 * HOUR;

/** @param {Date} at */
const offset = at => offsetFormat.formatToParts(at).find(part => part.type === 'timeZoneName')?.value ?? '';
/** @param {Date} at */
const time = at => clockFormat.format(at).replace(/\s/g, ' ').toLowerCase();
/** @param {Date} at @param {number} now */
const day = (at, now) => `${dayFormat.format(at).replace(',', '')}${Math.abs(at.getTime() - now) > FAR ? ` ${yearFormat.format(at)}` : ''}`;
/** The hour that happens twice when daylight saving ends needs its offset to be clear. @param {Date} at */
const twice = at => [-HOUR, HOUR].some(step => { const other = new Date(at.getTime() + step); return time(other) === time(at) && offset(other) !== offset(at); }) ? ` ${offset(at)}` : '';

/** "3:40 pm" @param {string} value */
export const clock = value => time(new Date(value));
/** "Mon 28 Dec, 9:39 pm". The year is added only for dates far from today. @param {string} value @param {number} [now] */
export const date = (value, now = Date.now()) => { const at = new Date(value); return `${day(at, now)}, ${time(at)}${twice(at)}`; };
/** "Mon 28 Dec, 9:00 am to 11:00 am", or both days when it ends on another day. @param {string} from @param {string} to @param {number} [now] */
export const dateRange = (from, to, now = Date.now()) => {
  const start = new Date(from), end = new Date(to);
  return `${date(from, now)} to ${day(start, now) === day(end, now) ? `${time(end)}${twice(end)}` : date(to, now)}`;
};
/** "Mon 28 Dec, 9 am": a time short enough for a small button. @param {string} value @param {number} [now] */
export const shortDate = (value, now = Date.now()) => date(value, now).replace(':00 ', ' ');
