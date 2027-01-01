// Technicians' mobile numbers (D-062, docs/TECHNICIAN_PHONES.md). Shared by the server, the pages and the tests.
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** An Australian mobile number in one form, such as +61400000000, or null. The same rule as care_mobile() in the database. @param {unknown} value */
export function mobileNumber(value) {
  const found = typeof value === 'string' && /^(?:0061|61|)0?(4\d{8})$/.exec(value.replace(/\D/g, ''));
  return found ? `+61${found[1]}` : null;
}
/** As people write it: 0400 000 000. @param {string} number */
export const showMobile = number => number.replace(/^\+61(\d{3})(\d{3})(\d{3})$/, '0$1 $2 $3');
export const MOBILE_HINT = 'Enter an Australian mobile number, such as 0400 000 000.';
export const isCode = value => typeof value === 'string' && /^\d{6}$/.test(value);

/** @typedef {{ mode: 'off' | 'practice' | 'on', technician: boolean, number: string | null, checked: boolean, request: { phone: string, status: 'pending' | 'declined', note: string | null, proven: boolean } | null }} PhoneState */
/** @param {any} value @returns {PhoneState} */
export function readPhoneState(value) {
  const request = object(value) ? value.request : undefined;
  if (!object(value) || !['off', 'practice', 'on'].includes(value.mode) || typeof value.technician !== 'boolean' || typeof value.checked !== 'boolean'
    || !(value.number === null || mobileNumber(value.number)) || !(request === null || (object(request) && mobileNumber(request.phone) && ['pending', 'declined'].includes(request.status)
      && typeof request.proven === 'boolean' && (request.note === null || typeof request.note === 'string')))) throw new Error('Your mobile number could not be checked.');
  return value;
}
