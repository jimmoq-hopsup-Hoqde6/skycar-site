const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = value => typeof value === 'string' && DAY.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const keys = (value, names) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));

/** @typedef {{starts:string,ends:string}} Span */
/** @typedef {Span & {id:string,source:'skycar'|'google'}} Block */
/** @typedef {Span & {id:string,kind:'offered'|'requested'|'booked'|'fix'}} CalendarJob */
/** @typedef {{date:string,works:boolean,open:Span[],blocks:Block[],jobs:CalendarJob[]}} CalendarDay */
/** @typedef {{today:string,published:boolean,days:CalendarDay[]}} TechnicianCalendar */

const span = value => TIME.test(value?.starts) && (value.ends === '24:00' || TIME.test(value.ends));
const list = (value, check) => Array.isArray(value) && value.every(check);

/** @param {unknown} value @returns {TechnicianCalendar} */
export function readTechnicianCalendar(value) {
  const calendar = /** @type {any} */ (value);
  if (!calendar || !day(calendar.today) || typeof calendar.published !== 'boolean' || !list(calendar.days, item =>
    day(item?.date) && typeof item.works === 'boolean' && list(item.open, span)
    && list(item.blocks, block => span(block) && UUID.test(block.id) && ['skycar', 'google'].includes(block.source))
    && list(item.jobs, job => span(job) && UUID.test(job.id) && ['offered', 'requested', 'booked', 'fix'].includes(job.kind)))) {
    throw new Error('The calendar could not be verified.');
  }
  return calendar;
}

/** Block days or a time ({action:'block',id,from,to,starts,ends}), or open it again ({action:'open',id,date}).
 * The same id can be sent again safely.
 * @param {unknown} value */
export function readCalendarCommand(value) {
  const command = /** @type {any} */ (value);
  if (command?.action === 'block' && keys(command, ['action', 'id', 'from', 'to', 'starts', 'ends']) && UUID.test(command.id)
    && day(command.from) && day(command.to) && command.from <= command.to
    && ((command.starts === null && command.ends === null)
      || (command.from === command.to && TIME.test(command.starts) && TIME.test(command.ends) && command.starts < command.ends))) return command;
  if (command?.action === 'open' && keys(command, ['action', 'id', 'date']) && UUID.test(command.id)
    && (command.date === null || day(command.date))) return command;
  throw new Error('Choose a day, or a start and a later finish.');
}

/** "8 am", "8:30 am". @param {string} value */
export function clockTime(value) {
  if (value === '24:00') return 'midnight';
  const [hour, minute] = value.split(':').map(Number);
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, '0')}` : ''} ${hour < 12 ? 'am' : 'pm'}`;
}
/** @param {Span} value */
export const spanText = value => value.starts === '00:00' && value.ends === '24:00' ? 'All day' : `${clockTime(value.starts)} to ${clockTime(value.ends)}`;
/** @param {string} value @param {'short'|'long'} [length] */
export const dayName = (value, length = 'short') => new Intl.DateTimeFormat('en-AU', { weekday: length, day: 'numeric', month: length, timeZone: 'UTC' }).format(new Date(value));
export const wholeDay = value => value.starts === '00:00' && value.ends === '24:00';
