// Business account rules shared by the form, the API and its tests. The database checks them again.
import { ApplicationInputError, isAbn } from '../technician/application.mjs';

export const BUSINESS_KINDS = Object.freeze([
  { id: 'dealer', name: 'Car dealer' },
  { id: 'fleet', name: 'Company or government fleet' },
  { id: 'other', name: 'Another business with several cars' },
]);
export const businessKindName = id => BUSINESS_KINDS.find(kind => kind.id === id)?.name ?? 'Business';

const TEXT_FIELDS = {
  business_name: [2, 120, 'Enter your business name.'],
  contact_name: [2, 120, 'Enter your full name.'],
};
const FIELDS = [...Object.keys(TEXT_FIELDS), 'kind', 'phone', 'abn'];

export function readBusinessAccount(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !FIELDS.includes(key))) {
    throw new ApplicationInputError({});
  }
  const errors = {};
  const result = {};
  for (const [field, [min, max, message]] of Object.entries(TEXT_FIELDS)) {
    result[field] = typeof value[field] === 'string' ? value[field].trim() : '';
    if (result[field].length < min || result[field].length > max) errors[field] = message;
  }
  result.kind = value.kind;
  if (!BUSINESS_KINDS.some(kind => kind.id === value.kind)) errors.kind = 'Choose the kind of business.';
  result.phone = typeof value.phone === 'string' ? value.phone.trim() : '';
  if (!/^[0-9+ ()-]{8,20}$/.test(result.phone)) errors.phone = 'Enter a phone number we can call.';
  result.abn = typeof value.abn === 'string' ? value.abn.replace(/\s/g, '') : '';
  if (!isAbn(result.abn)) errors.abn = 'Check your ABN. It has 11 digits.';
  if (Object.keys(errors).length) throw new ApplicationInputError(errors);
  return result;
}
