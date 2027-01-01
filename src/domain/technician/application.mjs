import { MOBILE_HINT, mobileNumber } from './phone.mjs';
// Technician application rules shared by the form, the API and its tests. The database checks them again.
const TEXT_FIELDS = {
  contact_name: [2, 120, 'Enter your full name.'],
  business_name: [2, 120, 'Enter your business name.'],
  description: [10, 1000, 'Describe your work in at least 10 characters.'],
  insurer: [2, 120, 'Enter your insurance company.'],
  insurance_policy_number: [2, 60, 'Enter your policy number.'],
};
const FIELDS = [...Object.keys(TEXT_FIELDS), 'phone', 'abn', 'services', 'postcodes', 'insurance_valid_until', 'applicant_kind'];
const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];

// What customers see for a contractor, who has no business name: "Sam Example" becomes "Sam E.".
export function contractorPublicName(fullName) {
  const names = String(fullName).trim().split(/\s+/);
  return names.length > 1 ? `${names[0]} ${[...names.at(-1)][0].toUpperCase()}.` : names[0];
}

export class ApplicationInputError extends Error {
  constructor(fieldErrors) { super('Check the highlighted details.'); this.fieldErrors = fieldErrors; }
}

// Official ABN check digits: subtract 1 from the first digit, weight, and divide by 89.
export function isAbn(value) {
  if (!/^[1-9]\d{10}$/.test(value)) return false;
  return ABN_WEIGHTS.reduce((sum, weight, index) => sum + weight * (Number(value[index]) - (index === 0 ? 1 : 0)), 0) % 89 === 0;
}

const adelaideToday = now => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Adelaide', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
function realDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(value);
}
const list = value => Array.isArray(value) && value.every(item => typeof item === 'string') ? [...new Set(value)] : [];

export function readTechnicianApplication(value, now = new Date()) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !FIELDS.includes(key))) {
    throw new ApplicationInputError({});
  }
  if (value.applicant_kind !== undefined && !['business', 'contractor'].includes(value.applicant_kind)) throw new ApplicationInputError({});
  const errors = {};
  const result = {};
  if (value.applicant_kind === 'contractor') value = { ...value, business_name: contractorPublicName(value.contact_name ?? '') };
  for (const [field, [min, max, message]] of Object.entries(TEXT_FIELDS)) {
    result[field] = typeof value[field] === 'string' ? value[field].trim() : '';
    if (result[field].length < min || result[field].length > max) errors[field] = message;
  }
  result.phone = typeof value.phone === 'string' ? value.phone.trim() : '';
  if (!mobileNumber(result.phone) || !/^[0-9+ ()-]{8,20}$/.test(result.phone)) errors.phone = MOBILE_HINT;
  result.abn = typeof value.abn === 'string' ? value.abn.replace(/\s/g, '') : '';
  if (!isAbn(result.abn)) errors.abn = 'Check your ABN. It has 11 digits.';
  result.services = list(value.services);
  if (!result.services.length || result.services.some(item => !['repair', 'cleaning'].includes(item))) errors.services = 'Choose at least one service.';
  result.postcodes = list(value.postcodes);
  if (!result.postcodes.length || result.postcodes.length > 100 || result.postcodes.some(item => !/^\d{4}$/.test(item))) {
    errors.postcodes = 'Enter up to 100 four-digit postcodes, separated by commas.';
  }
  result.insurance_valid_until = value.insurance_valid_until;
  if (!realDate(value.insurance_valid_until) || value.insurance_valid_until < adelaideToday(now)) {
    errors.insurance_valid_until = 'Enter the date your current insurance runs out.';
  }
  // A contractor's public name comes from their full name, so any problem with it belongs there.
  if (value.applicant_kind === 'contractor') {
    if (errors.business_name) { delete errors.business_name; errors.contact_name = TEXT_FIELDS.contact_name[2]; }
    result.applicant_kind = 'contractor';
  }
  if (Object.keys(errors).length) throw new ApplicationInputError(errors);
  return result;
}
