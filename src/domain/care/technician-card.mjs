import { readTechnicianProfile } from './technician-profile.mjs';

/** @typedef {{id:string,photo:string|null,business_name:string,name:string|null,contractor:boolean,abn:string|null,insurer:string|null,insured_until:string,insured:boolean,verified:boolean,profile?:import('./technician-profile.mjs').TechnicianProfile}} TechnicianCard */
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const text = value => typeof value === 'string' && value ? value : null;

/** The Skycar ID card on a booking (D-032). Anything that can't be read leaves the card out, and never shows it as verified.
 * @param {unknown} value @returns {TechnicianCard|undefined} */
export function readTechnicianCard(value) {
  const card = /** @type {any} */ (value);
  if (!card || typeof card !== 'object' || !UUID.test(card.id) || !text(card.business_name)
    || typeof card.insured_until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(card.insured_until)) return undefined;
  const photo = UUID.test(card.photo ?? '') ? card.photo : null;
  const insured = card.insured === true;
  return { id: card.id, photo, business_name: card.business_name, name: text(card.name), contractor: card.contractor === true, abn: text(card.abn), insurer: text(card.insurer),
    insured_until: card.insured_until, insured, verified: card.verified === true && insured && photo !== null, profile: readTechnicianProfile(card.profile) };
}

/** The technician's Skycar registration number: the start of their Skycar record's id, so it never changes. */
export const registrationNumber = id => `SKY-${id.slice(0, 4)}-${id.slice(4, 8)}`.toUpperCase();
/** An ABN the way the ABN register writes it. */
export const formatAbn = abn => abn.replace(/^(\d{2})(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4');
const dayFormat = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const cardDay = day => dayFormat.format(new Date(`${day}T00:00:00Z`));
