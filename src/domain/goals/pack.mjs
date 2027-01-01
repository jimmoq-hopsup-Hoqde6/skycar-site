// Surprise gifts ("packs") when a technician's turnover reaches $5,000, then $15,000, and a reward once a customer has spent enough
// (docs/GOALS.md). The database decides who has earned one. Never write here or on any page what they are: this code is public.
// Technicians and customers see a surprise, and never a word about turnover, spending or an amount. Customers may count dots.

/** Off until the owner's lawyer and accountant have answered. @param {Record<string, string | undefined>} env */
export const packOn = env => env.TECHNICIAN_PACK === 'on';
/** The same for the customers' reward. @param {Record<string, string | undefined>} env */
export const customerRewardOn = env => env.CUSTOMER_REWARD === 'on';

// A dot on the customers' bar, so one referred friend moves it by exactly one dot (customer_bonus in the database).
const DOT_CENTS = 25000;

/** What a job adds to the customers' bar: a point for each whole dollar paid by card, as in customer_spent_cents. @param {number} cents */
export const jobPoints = cents => Math.max(0, Math.floor(cents / 100));
/** For one booking. `bar`: "closed" until there is a Garage, "unlocked" while the reward waits to be collected, "done" once it has been.
 * @typedef {{ bar: 'closed' | 'open' | 'unlocked' | 'done', extra_cents: number }} JobPoints */
/** @param {any} value @returns {JobPoints | null} */
export const readJobPoints = value => value && ['closed', 'open', 'unlocked', 'done'].includes(value.bar) && Number.isSafeInteger(value.extra_cents) && value.extra_cents >= 0 ? { bar: value.bar, extra_cents: value.extra_cents } : null;

// Without a car in the Garage a customer only hears that the Garage opens the bar, and nothing about how far it is.
const CLOSED = { percent: 0, earned: false, close: false, address: null, sent_at: null, previous_sent_at: null, needs_garage: true };

/** What the person's own page gets: how full the bar is and whether they are close, never turnover, spending or an amount.
 * Full only once it is earned, and then it stays full, also after a refund. @param {ReturnType<typeof readPack>} pack */
export const giftFor = ({ total_cents, from_cents, target_cents, earned, address, sent_at, previous_sent_at, close_cents, needs_garage, bonus, friends_gift }) => needs_garage ? { ...CLOSED } : ({
  percent: earned ? 100 : Math.max(0, Math.min(99, Math.floor((total_cents - from_cents) / (target_cents - from_cents) * 100))), earned, close: !earned && close_cents !== undefined && total_cents >= close_cents, address, sent_at, previous_sent_at, ...(bonus && !earned && { bonus }),
  ...(bonus && { dots: { total: target_cents / DOT_CENTS, reached: earned ? target_cents / DOT_CENTS : Math.floor(total_cents / DOT_CENTS) } }), ...(friends_gift && { friends_gift }) });

/** Bonus points on the customers' bar. `invite` is false while referrals are switched off.
 * @typedef {{ car_points: number, cars_max: number, cars: number, friend_points: number, friends: number, invite: boolean }} Bonus */
/** @param {any} value @returns {{ bonus?: Bonus }} */
function readBonus(value) {
  if (value === undefined) return {};
  const [car_points, cars_max, cars, friend_points, friends] = [value?.car_points, value?.cars_max, value?.cars, value?.friend_points, value?.friends];
  if (![car_points, cars_max, cars, friend_points, friends].every(cents)) fail();
  return { bonus: { car_points, cars_max, cars, friend_points, friends, invite: value.invite === true } };
}

/** The customers' second surprise, for friends they referred whose first job is finished.
 * @typedef {{ needed: number, friends: number, earned: boolean, address: PostalAddress | null, sent_at: string | null, invite: boolean }} FriendsGift */
/** @param {any} value @returns {{ friends_gift?: FriendsGift }} */
function readFriendsGift(value) {
  if (value === undefined) return {};
  if (!cents(value?.needed) || !cents(value.friends) || typeof value.earned !== 'boolean' || !(value.sent_at === null || time(value.sent_at))) fail();
  return { friends_gift: { needed: value.needed, friends: value.friends, earned: value.earned, address: readAddress(value.address), sent_at: value.sent_at, invite: value.invite === true } };
}
/** @param {any} value @returns {{ dots?: { total: number, reached: number } }} */
function readDots(value) {
  if (value === undefined) return {};
  if (!cents(value?.total) || value.total < 1 || value.total > 20 || !cents(value.reached) || value.reached > value.total) fail();
  return { dots: { total: value.total, reached: value.reached } };
}

/** @param {any} value */
export function readGift(value) {
  if (!Number.isSafeInteger(value?.percent) || value.percent < 0 || value.percent > 100 || typeof value.earned !== 'boolean' || typeof value.close !== 'boolean' || ![value.sent_at, value.previous_sent_at].every(at => at === null || time(at))) fail();
  return { percent: /** @type {number} */ (value.percent), earned: /** @type {boolean} */ (value.earned), close: /** @type {boolean} */ (value.close), address: readAddress(value.address), sent_at: /** @type {string | null} */ (value.sent_at), previous_sent_at: /** @type {string | null} */ (value.previous_sent_at), ...(value.needs_garage === true && { needs_garage: true }), ...readBonus(value.bonus), ...readDots(value.dots), ...readFriendsGift(value.friends_gift) };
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
  if (!cents(value?.total_cents) || !cents(value.from_cents) || !cents(value.target_cents) || value.target_cents <= value.from_cents || typeof value.earned !== 'boolean' || ![value.sent_at, value.previous_sent_at].every(at => at === null || time(at))) fail();
  return { total_cents: /** @type {number} */ (value.total_cents), from_cents: /** @type {number} */ (value.from_cents), target_cents: /** @type {number} */ (value.target_cents), earned: /** @type {boolean} */ (value.earned),
    ...(cents(value.close_cents) && { close_cents: /** @type {number} */ (value.close_cents) }), address: readAddress(value.address), sent_at: /** @type {string | null} */ (value.sent_at), previous_sent_at: /** @type {string | null} */ (value.previous_sent_at), ...(value.needs_garage === true && { needs_garage: true }), ...readBonus(value.bonus), ...readFriendsGift(value.friends_gift) };
}
/** @param {any} value @returns {{ person_id: string, gift: number, name: string, total_cents: number, address: PostalAddress | null, asked_at: string | null, sent_at: string | null }[]} */
export function readPacks(value) {
  if (!Array.isArray(value)) fail();
  return value.map(item => {
    if (!text(item?.person_id) || !Number.isSafeInteger(item.gift) || item.gift < 1 || !text(item.name) || !cents(item.total_cents) || ![item.asked_at, item.sent_at].every(at => at === null || time(at))) fail();
    return { person_id: item.person_id, gift: item.gift, name: item.name, total_cents: item.total_cents, address: readAddress(item.address), asked_at: item.asked_at, sent_at: item.sent_at };
  });
}
