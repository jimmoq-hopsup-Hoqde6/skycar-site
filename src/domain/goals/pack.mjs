// The surprise reward (the "pack") for a technician's first $5,000 (docs/GOALS.md). The database decides who has earned it.
// Never write here or on any page what it is: this code is public.

/** Off until the owner's lawyer and accountant have answered. @param {Record<string, string | undefined>} env */
export const packOn = env => env.TECHNICIAN_PACK === 'on';

/** The numbered steps on the reward bar, and how much of it is filled. A reward that was earned stays full, also after a refund.
 * @param {{ turnover_cents: number, target_cents: number, earned: boolean }} pack */
export function rewardTrack({ turnover_cents, target_cents, earned }) {
  const done = earned ? target_cents : Math.min(turnover_cents, target_cents);
  return { done: Math.floor(done / 100), target: target_cents / 100, percent: done / target_cents * 100,
    steps: [1, 2, 3, 4, 5].map(step => ({ dollars: target_cents * step / 500, passed: done >= target_cents * step / 5 })) };
}

export const STATES = ['SA', 'VIC', 'NSW', 'QLD', 'WA', 'TAS', 'ACT', 'NT'];
/** @typedef {{ name: string, street: string, suburb: string, state: string, postcode: string }} PostalAddress */

const text = value => typeof value === 'string';
const time = value => text(value) && Number.isFinite(Date.parse(value));
const cents = value => Number.isSafeInteger(value) && value >= 0;
const fail = () => { throw new Error('Unsupported pack response'); };

/** @param {any} value @returns {{ address: PostalAddress | null, errors: Record<string, string> }} */
export function checkAddress(value) {
  const get = (name, max) => { const found = text(value?.[name]) ? value[name].trim().replace(/\s+/g, ' ') : ''; return found.length <= max ? found : ''; };
  const address = { name: get('name', 100), street: get('street', 150), suburb: get('suburb', 80), state: get('state', 3), postcode: get('postcode', 4) };
  const errors = {
    ...(address.name.length < 2 && { name: 'Enter the name for the parcel.' }),
    ...(address.street.length < 4 && { street: 'Enter the street address or PO Box.' }),
    ...(address.suburb.length < 2 && { suburb: 'Enter the suburb.' }),
    ...(!STATES.includes(address.state) && { state: 'Choose the state.' }),
    ...(!/^\d{4}$/.test(address.postcode) && { postcode: 'Enter the 4-digit postcode.' }),
  };
  return Object.keys(errors).length ? { address: null, errors } : { address, errors };
}
/** @param {any} value @returns {PostalAddress | null} */
const readAddress = value => value === null ? null : checkAddress(value).address ?? fail();
/** @param {PostalAddress} address */
export const addressLines = address => [address.name, address.street, `${address.suburb} ${address.state} ${address.postcode}`];

/** @param {any} value */
export function readPack(value) {
  if (!cents(value?.turnover_cents) || !cents(value.target_cents) || typeof value.earned !== 'boolean' || !(value.sent_at === null || time(value.sent_at))) fail();
  return { turnover_cents: /** @type {number} */ (value.turnover_cents), target_cents: /** @type {number} */ (value.target_cents), earned: /** @type {boolean} */ (value.earned),
    address: readAddress(value.address), sent_at: /** @type {string | null} */ (value.sent_at) };
}
/** @param {any} value @returns {{ expert_id: string, business_name: string, turnover_cents: number, address: PostalAddress | null, asked_at: string | null, sent_at: string | null }[]} */
export function readPacks(value) {
  if (!Array.isArray(value)) fail();
  return value.map(item => {
    if (!text(item?.expert_id) || !text(item.business_name) || !cents(item.turnover_cents) || ![item.asked_at, item.sent_at].every(at => at === null || time(at))) fail();
    return { expert_id: item.expert_id, business_name: item.business_name, turnover_cents: item.turnover_cents, address: readAddress(item.address), asked_at: item.asked_at, sent_at: item.sent_at };
  });
}
