// What the Garage car page shows and saves (docs/GARAGE_CAR_PAGE.md). Pure, so the page, the server and the tests agree.
import { GarageError, uuidPattern } from './vehicles.mjs';

export const FUELS = Object.freeze({ petrol: 'Petrol', diesel: 'Diesel', hybrid: 'Hybrid', electric: 'Electric', lpg: 'LPG' });
export const TRANSMISSIONS = Object.freeze({ automatic: 'Automatic', manual: 'Manual' });
export const COVERS = Object.freeze({ comprehensive: 'Comprehensive', third_party_fire_theft: 'Third party, fire and theft', third_party: 'Third party' });
export const SOON_DAYS = 30;
export const SOON_KM = 1000;

const DAY = 86400000;
/** @param {unknown} value */
export const isDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`))
  && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
export const adelaideToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Adelaide', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
/** @param {string} from @param {string} to */
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
/** @param {string} value */
export const showDate = value => new Date(`${value}T00:00:00Z`).toLocaleDateString('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
/** @param {number} value */
export const showKm = value => `${value.toLocaleString('en-AU')} km`;

const oneOf = list => value => Object.hasOwn(list, value);
const whole = value => Number.isInteger(value) && value >= 0 && value <= 2_000_000;
const text = max => value => typeof value === 'string' && value.trim().length >= 1 && value.trim().length <= max;
const FIELDS = {
  fuel: [oneOf(FUELS), 'Choose a fuel.'], transmission: [oneOf(TRANSMISSIONS), 'Choose automatic or manual.'],
  vin: [value => typeof value === 'string' && /^[A-Z0-9]{5,17}$/.test(value), 'A VIN has up to 17 letters and numbers.'],
  rego_expires_on: [isDate, 'Enter a date.'], service_due_on: [isDate, 'Enter a date.'], service_due_km: [whole, 'Enter whole kilometres.'],
  insurance_cover: [oneOf(COVERS), 'Choose a type of cover.'], insurer: [text(80), 'Enter up to 80 characters.'], insurance_renews_on: [isDate, 'Enter a date.'],
  on_date: [isDate, 'Enter a date.'], km: [whole, 'Enter whole kilometres.'], body: [text(2000), 'Write something, up to 2,000 characters.'],
  entry_id: [value => typeof value === 'string' && uuidPattern.test(value), 'Reload the page and try again.'],
};
/** For each command: the fields it needs, then the ones that may be left empty. */
const COMMANDS = {
  details: [[], ['fuel', 'transmission', 'vin', 'rego_expires_on', 'service_due_on', 'service_due_km', 'insurance_cover', 'insurer', 'insurance_renews_on']],
  odometer: [['on_date', 'km'], []], service: [['on_date'], ['km', 'body']], reminder: [['on_date', 'body'], []], note: [['body'], []],
  finish: [['entry_id'], []], remove: [['entry_id'], []],
};

/** Checks a change before it goes to the database, which checks it again. */
export function validateCarCommand(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.hasOwn(COMMANDS, input.command) || !input.payload || typeof input.payload !== 'object' || Array.isArray(input.payload)) {
    throw new GarageError('VALIDATION_FAILED', 400, 'Check the details and try again.');
  }
  const [needed, optional] = COMMANDS[input.command], payload = {}, errors = {};
  for (const [name, value] of Object.entries(input.payload)) {
    if (!needed.includes(name) && !optional.includes(name)) errors[name] = 'This field is not accepted.';
    else if (value === null && optional.includes(name)) payload[name] = null;
    else {
      const tidy = name === 'vin' && typeof value === 'string' ? value.replace(/\s/g, '').toUpperCase() : typeof value === 'string' ? value.trim() : value;
      if (FIELDS[name][0](tidy)) payload[name] = tidy; else errors[name] = FIELDS[name][1];
    }
  }
  for (const name of needed) if (!(name in input.payload)) errors[name] = FIELDS[name][1];
  if (['odometer', 'service'].includes(input.command) && payload.on_date && daysBetween(adelaideToday(), payload.on_date) > 1) errors.on_date = 'This date is in the future.';
  if (Object.keys(errors).length) throw new GarageError('VALIDATION_FAILED', 400, Object.values(errors)[0], errors);
  return { command: input.command, payload };
}

/** The newest reading by its own date. A logged service with kilometres counts too. */
export function latestReading(entries) {
  return entries.filter(entry => ['odometer', 'service'].includes(entry.kind) && entry.km !== null)
    .sort((a, b) => b.on_date.localeCompare(a.on_date) || b.km - a.km)[0] ?? null;
}

/** Everything with a date or a distance, soonest first. */
export function dueItems(details, entries, today) {
  const km = latestReading(entries)?.km ?? null, d = details ?? {}, items = [];
  const add = (id, label, date, extra = {}) => { if (date) items.push({ id, label, date, days: daysBetween(today, date), kmLeft: null, ...extra }); };
  add('rego', 'Registration', d.rego_expires_on);
  const kmLeft = Number.isInteger(d.service_due_km) && km !== null ? d.service_due_km - km : null;
  if (d.service_due_on) add('service', 'Next service', d.service_due_on, { kmLeft });
  else if (kmLeft !== null) items.push({ id: 'service', label: 'Next service', date: null, days: null, kmLeft });
  add('insurance', 'Insurance renewal', d.insurance_renews_on);
  for (const entry of entries) if (entry.kind === 'reminder' && !entry.done_at) add(entry.id, entry.body, entry.on_date);
  return items.map(item => ({ ...item,
    overdue: (item.days !== null && item.days < 0) || (item.kmLeft !== null && item.kmLeft < 0),
    soon: (item.days !== null && item.days <= SOON_DAYS) || (item.kmLeft !== null && item.kmLeft <= SOON_KM) }))
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || Number(b.soon) - Number(a.soon) || (a.days ?? Infinity) - (b.days ?? Infinity));
}

export function dueText({ days, kmLeft, overdue }) {
  if (kmLeft !== null && kmLeft < 0 && !(days !== null && days < 0)) return `${showKm(-kmLeft)} overdue`;
  if (days === null) return `In ${showKm(kmLeft)}`;
  if (overdue) return days === -1 ? '1 day overdue' : `${-days} days overdue`;
  return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
}

/** The card at the top. It never says "all good" about a car with no dates saved. */
export function carStatus(items) {
  const overdue = items.filter(item => item.overdue), soon = items.filter(item => item.soon && !item.overdue);
  if (overdue.length) return { tone: 'late', title: overdue.length === 1 ? '1 thing is overdue' : `${overdue.length} things are overdue`, detail: overdue[0].label };
  if (soon.length) return { tone: 'soon', title: 'Coming up soon', detail: `${soon[0].label}: ${dueText(soon[0]).toLowerCase()}` };
  if (items.length) return { tone: 'good', title: 'All good', detail: `Nothing due in the next ${SOON_DAYS} days` };
  return { tone: 'empty', title: 'Add your dates', detail: 'Rego, service and insurance' };
}

/** A calendar file for one all-day date, for the phone's own calendar. */
export function calendarFile(title, date, uid) {
  const plain = date.replaceAll('-', ''), next = new Date(Date.parse(`${date}T00:00:00Z`) + DAY).toISOString().slice(0, 10).replaceAll('-', '');
  const safe = title.replace(/[\r\n]+/g, ' ').replace(/([\\,;])/g, '\\$1');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Skycar//Garage//EN', 'BEGIN:VEVENT', `UID:${uid}@skycar`, `DTSTAMP:${plain}T000000Z`, `DTSTART;VALUE=DATE:${plain}`, `DTEND;VALUE=DATE:${next}`,
    `SUMMARY:${safe}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${safe}`, 'TRIGGER:-P7D', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
