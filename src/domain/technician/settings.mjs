// The technician's Profile page (D-061): what it shows, what can be changed, and why an account can't be deleted yet.
// Shared by the server, the page and the tests. The database checks everything again.
import { personalDetails } from '../care/personal-details.mjs';
import { contractorPublicName, isAbn } from './application.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string';
const instant = value => text(value) && Number.isFinite(Date.parse(value));
const count = value => Number.isSafeInteger(value) && value >= 0;
const keysAre = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

/** Why no new jobs arrive, in the order to fix them. `href` is where to do that. */
export const STOPPED_BY = Object.freeze({
  hidden: { text: 'You’ve switched new jobs off.', link: 'Switch them on', href: '/technician/profile' },
  insurance: { text: 'Your insurance date has passed.', link: 'Update my insurance', href: '/technician/profile/details' },
  membership: { text: 'Your trial is over.', link: 'See my membership', href: '/technician/membership' },
  photo: { text: 'Your photo isn’t approved yet.', link: 'See my photo', href: '/technician/profile/details' },
  filters: { text: 'You haven’t chosen the jobs you can do.', link: 'Set my job filters', href: '/technician/filters' },
  hours: { text: 'You have no open hours in the next two weeks.', link: 'Set my hours', href: '/technician/availability' },
});

/** @typedef {{ bookings: number, unfinished: number, guarantee_until: string | null, unpaid: number, reserve_cents: number }} OpenItems */
/** @typedef {{ kind: 'business' | 'contractor', contact_name: string, phone: string, abn: string, insurer: string, insurance_policy_number: string }} Applied */
/** @typedef {{ hidden_since: string | null, business_name: string, description: string, insurance_valid_until: string, application: Applied | null, change: { status: 'pending' | 'declined', submitted_at: string, note: string | null, details: Record<string, string> } | null, stopped_by: (keyof typeof STOPPED_BY)[], open: OpenItems, email: string | null }} Settings */

/** @param {any} value @returns {Settings} */
export function readSettings(value) {
  const { application, change, open } = object(value) ? value : {};
  if (!object(value) || !(value.hidden_since === null || instant(value.hidden_since)) || ![value.business_name, value.description, value.insurance_valid_until].every(text)
    || !(value.email === null || text(value.email))
    || !(application === null || (object(application) && ['business', 'contractor'].includes(application.kind) && [application.contact_name, application.phone, application.abn, application.insurer, application.insurance_policy_number].every(text)))
    || !(change === null || (object(change) && ['pending', 'declined'].includes(change.status) && instant(change.submitted_at) && (change.note === null || text(change.note)) && object(change.details) && Object.values(change.details).every(text)))
    || !Array.isArray(value.stopped_by) || value.stopped_by.some(reason => !Object.hasOwn(STOPPED_BY, reason))
    || !object(open) || ![open.bookings, open.unfinished, open.unpaid, open.reserve_cents].every(count) || !(open.guarantee_until === null || instant(open.guarantee_until))) throw new Error('Your profile could not be verified.');
  return value;
}

/** What has to be finished first, in plain words. Empty when the account can be deleted. @param {OpenItems} open @param {(value: string) => string} day */
export function stillOpen(open, day) {
  const jobs = number => number === 1 ? '1 job' : `${number} jobs`;
  return [
    open.bookings > 0 && `You have ${jobs(open.bookings)} booked. Finish ${open.bookings === 1 ? 'it' : 'them'}, or cancel together with the customer.`,
    open.unfinished > 0 && `${jobs(open.unfinished)} ${open.unfinished === 1 ? 'is' : 'are'} waiting for the customer’s sign-off, or for a problem to be put right.`,
    open.unpaid > 0 && `You’re still to be paid for ${jobs(open.unpaid)}. Check your payment details, so the money can reach you.`,
    open.guarantee_until !== null && `Your last job’s 7-day guarantee runs until ${day(open.guarantee_until)}.`,
    open.reserve_cents > 0 && 'Skycar still holds your warranty reserve. Contact us to get it back.',
  ].filter(item => item !== false);
}

export class SettingsInputError extends Error {
  /** @param {Record<string, string>} fieldErrors */
  constructor(fieldErrors) { super('Check the highlighted details.'); this.fieldErrors = fieldErrors; }
}

const CHECKED = {
  contact_name: [2, 120, 'Enter your full name.'], business_name: [2, 120, 'Enter your business name.'],
  insurer: [2, 120, 'Enter your insurance company.'], insurance_policy_number: [2, 60, 'Enter your policy number.'],
};
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Adelaide' }).format(new Date());

/**
 * One change from the Profile page. `details` holds only what Skycar checks first; the rest is saved straight away.
 * @param {any} value
 * @returns {{ action: 'hide' | 'show' } | { action: 'save', description: string, phone: string | null } | { action: 'send', details: Record<string, string> }}
 */
export function readSettingsCommand(value) {
  if (keysAre(value, ['action']) && ['hide', 'show'].includes(value.action)) return { action: value.action };
  /** @type {Record<string, string>} */
  const errors = {};
  if (value?.action === 'save' && keysAre(value, ['action', 'description', 'phone']) && text(value.description) && (value.phone === null || text(value.phone))) {
    const description = value.description.trim(), phone = value.phone === null ? null : value.phone.trim();
    if (description.length < 10 || description.length > 1000) errors.description = 'Describe your work in 10 to 1,000 characters.';
    // Customers read this while they compare prices, so the same rule as in the chat.
    else if (personalDetails(description)) errors.description = 'Please leave out phone numbers, emails, addresses, links and social media. Customers book you through Skycar.';
    if (phone !== null && !/^[0-9+ ()-]{8,20}$/.test(phone)) errors.phone = 'Enter a phone number we can call.';
    if (Object.keys(errors).length) throw new SettingsInputError(errors);
    return { action: 'save', description, phone };
  }
  if (value?.action === 'send' && keysAre(value, ['action', 'kind', 'details']) && [null, 'business', 'contractor'].includes(value.kind) && object(value.details)) {
    const applied = value.kind !== null, fields = ['business_name', 'insurance_valid_until', ...(applied ? ['contact_name', 'abn', 'insurer', 'insurance_policy_number'] : [])];
    // A contractor has no business name: customers see "Sam E.", made from their full name.
    const given = value.kind === 'contractor' ? { ...value.details, business_name: contractorPublicName(value.details.contact_name ?? '') } : value.details;
    if (!keysAre(given, fields) || !Object.values(given).every(text)) throw new SettingsInputError({});
    const details = Object.fromEntries(Object.entries(given).map(([key, entry]) => [key, key === 'abn' ? entry.replace(/\s/g, '') : entry.trim()]));
    for (const [field, [min, max, message]] of Object.entries(CHECKED)) if (Object.hasOwn(details, field) && (details[field].length < min || details[field].length > max)) errors[field] = message;
    if (!errors.business_name && personalDetails(details.business_name)) errors.business_name = 'Use your business name only, without contact details or a website.';
    if (applied && !isAbn(details.abn)) errors.abn = 'Check your ABN. It has 11 digits.';
    const date = new Date(`${details.insurance_valid_until}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(details.insurance_valid_until) || !Number.isFinite(date.getTime()) || !date.toISOString().startsWith(details.insurance_valid_until)
      || details.insurance_valid_until < today()) errors.insurance_valid_until = 'Enter the date your current insurance runs out.';
    if (value.kind === 'contractor' && errors.business_name) { delete errors.business_name; errors.contact_name = CHECKED.contact_name[2]; }
    if (Object.keys(errors).length) throw new SettingsInputError(errors);
    return { action: 'send', details };
  }
  throw new SettingsInputError({});
}

/** The names of the details staff check, for their page and the technician's. */
export const CHECKED_LABELS = Object.freeze({ contact_name: 'Full name', business_name: 'Business name', abn: 'ABN', insurer: 'Insurance company', insurance_policy_number: 'Policy number', insurance_valid_until: 'Insured until' });
/** Typed by the technician to confirm. */
export const DELETE_WORD = 'DELETE';
