import { cleaningPackage } from '../care/cleaning.mjs';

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

/** @typedef {'offered'|'requested'|'booked'|'started'|'done'|'cancelling'|'fix'} WeekJobKind */
/** @typedef {Span & {id:string,kind:WeekJobKind,service:'repair'|'cleaning',needs:string[]|null,package:string|null,vehicle:string,place:string,pay_cents:number|null,paid:'waiting'|'held'|'sent'|null}} WeekJob */
/** @typedef {{date:string,works:boolean,open:Span[],blocks:Block[],jobs:WeekJob[]}} WeekDay */
/** @typedef {{today:string,monday:string,published:boolean,untimed:string[],requests:number,days:WeekDay[],terms:{gst:boolean|null,ready:boolean,reserve_percent:number|null}}} TechnicianWeek */

const weekJobs = ['offered', 'requested', 'booked', 'started', 'done', 'cancelling', 'fix'];
const whole = value => Number.isSafeInteger(value) && value >= 0;
const words = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;

/** One week of jobs, pay, free and blocked time, from care_technician_week. @param {unknown} value @returns {TechnicianWeek} */
export function readTechnicianWeek(value) {
  const week = /** @type {any} */ (value);
  if (!week || !day(week.today) || !day(week.monday) || typeof week.published !== 'boolean' || !whole(week.requests)
    || !list(week.untimed, id => UUID.test(id)) || !week.terms || ![true, false, null].includes(week.terms.gst) || typeof week.terms.ready !== 'boolean'
    || !(week.terms.reserve_percent === null || whole(week.terms.reserve_percent))
    || !list(week.days, (item, index) => item?.date === addDays(week.monday, index) && typeof item.works === 'boolean' && list(item.open, span)
      && list(item.blocks, block => span(block) && UUID.test(block.id) && ['skycar', 'google'].includes(block.source))
      && list(item.jobs, job => span(job) && UUID.test(job.id) && weekJobs.includes(job.kind) && ['repair', 'cleaning'].includes(job.service)
        && (job.needs === null || list(job.needs, need => words(need, 20))) && (job.package === null || words(job.package, 40))
        && words(job.vehicle, 250) && words(job.place, 100)
        && ((job.pay_cents === null && job.paid === null) || (whole(job.pay_cents) && ['waiting', 'held', 'sent'].includes(job.paid)))))
    || week.days.length !== 7) throw new Error('The calendar could not be verified.');
  return week;
}

/** @param {string} date @param {number} days */
export const addDays = (date, days) => new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);

/** What a job is, in two or three words. `needs` is what the damage calls for (jobNeeds).
 * @param {{service:string,needs:string[]|null,package:string|null}} job */
export function jobName({ service, needs, package: chosen }) {
  if (service === 'cleaning') return cleaningPackage(chosen)?.name ?? 'Cleaning';
  const scratch = needs?.includes('paint'), dent = needs?.some(need => need === 'dent' || need === 'pdr'), wheels = needs?.includes('wheels');
  const parts = [scratch && 'scratch', dent && 'dent', wheels && 'wheel'].filter(part => typeof part === 'string');
  if (!parts.length || needs?.includes('other')) return 'Repair';
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
  return `${text[0].toUpperCase()}${text.slice(1)} repair`;
}

/** What the week's booked jobs pay. Only confirmed and finished work counts, never an offer or a booking still to be confirmed.
 * @param {TechnicianWeek} week */
export function weekPay(week) {
  const jobs = week.days.flatMap(item => item.jobs).filter(job => ['booked', 'started', 'done'].includes(job.kind) && job.pay_cents !== null);
  const sum = items => items.reduce((total, job) => total + (job.pay_cents ?? 0), 0);
  return { jobs: jobs.length, cents: sum(jobs), unpaid_cents: sum(jobs.filter(job => job.paid === 'waiting')) };
}

/** "February 2027", or "Dec 2026 to Jan 2027" for a week across two months. @param {string} monday */
export function weekTitle(monday) {
  const name = (date, month, year = true) => new Intl.DateTimeFormat('en-AU', { month, ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(date));
  const sunday = addDays(monday, 6);
  return monday.slice(0, 7) === sunday.slice(0, 7) ? name(monday, 'long') : `${name(monday, 'short', monday.slice(0, 4) !== sunday.slice(0, 4))} to ${name(sunday, 'short')}`;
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
export const dayName = (value, length = 'short') => new Intl.DateTimeFormat('en-AU', { weekday: length, day: 'numeric', month: length, timeZone: 'UTC' }).format(new Date(value)).replace(',', '');
export const wholeDay = value => value.starts === '00:00' && value.ends === '24:00';
