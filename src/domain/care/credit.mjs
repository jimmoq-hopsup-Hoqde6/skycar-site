// Credit off a card payment and referral rewards (docs/CREDITS.md, docs/REFERRALS.md). The database owns the rules;
// this checks what is shown, and holds the amounts that pages show before anyone has signed in.

/** Must match care_referral_rules() in the database. A unit test checks it. */
export const REFERRAL_OFFER = Object.freeze({ friend_cents: 2000, friend_min_total_cents: 20000, reward_cents: 2500, reward_min_total_cents: 25000 });

const LABELS = Object.freeze({ referral_friend: 'Friend discount', referral_reward: 'Your referral reward', voucher: 'Gift voucher' });
export const REFERRAL_CODE = /^[A-HJKMNP-Z2-9]{8}$/;

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = value => Number.isSafeInteger(value) && value >= 0;

/** People type codes with spaces, dashes and small letters. */
export const cleanCode = value => typeof value === 'string' ? value.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
/** ABCD-EFGH is easier to read out. */
export const showCode = code => `${code.slice(0, 4)}-${code.slice(4)}`;

/**
 * What comes off a booking, or null when there is nothing to show or the numbers don't add up.
 * Only a voucher keeps its id, which the customer needs to take it off again.
 * @param {any} value
 * @returns {{ total_cents: number, card_cents: number, credits: { id?: string, kind: string, label: string, amount_cents: number }[] } | null}
 */
export function readCredit(value) {
  if (!object(value) || !count(value.total_cents) || !count(value.card_cents) || !Array.isArray(value.credits) || !value.credits.length) return null;
  if (!value.credits.every(item => object(item) && Object.hasOwn(LABELS, item.kind) && count(item.amount_cents) && item.amount_cents > 0)) return null;
  const credits = value.credits.map(item => ({ ...(item.kind === 'voucher' ? { id: item.id } : {}), kind: item.kind, label: LABELS[item.kind], amount_cents: item.amount_cents }));
  if (credits.reduce((sum, item) => sum + item.amount_cents, value.card_cents) !== value.total_cents) return null;
  return { total_cents: value.total_cents, card_cents: value.card_cents, credits };
}

/** @typedef {'ready' | 'used' | 'expired' | 'cancelled'} RewardState */
/** @typedef {{ state: RewardState, amount_cents: number, expires_at: string }} Reward */
/** @param {any} value */
export function readReferrals(value) {
  if (!object(value) || !(value.code === null || REFERRAL_CODE.test(value.code)) || !Array.isArray(value.rewards)
    || ![value.friend_cents, value.min_total_cents, value.reward_cents, value.reward_min_total_cents, value.reward_months, value.rewards_per_year, value.friends_waiting].every(count)
    || !value.rewards.every(item => object(item) && ['ready', 'used', 'expired', 'cancelled'].includes(item.state) && count(item.amount_cents) && Number.isFinite(Date.parse(item.expires_at)))) {
    throw new Error('Unsupported referrals');
  }
  return {
    code: /** @type {string | null} */ (value.code),
    friend_cents: /** @type {number} */ (value.friend_cents), min_total_cents: /** @type {number} */ (value.min_total_cents),
    reward_cents: /** @type {number} */ (value.reward_cents), reward_min_total_cents: /** @type {number} */ (value.reward_min_total_cents),
    reward_months: /** @type {number} */ (value.reward_months), rewards_per_year: /** @type {number} */ (value.rewards_per_year),
    friends_waiting: /** @type {number} */ (value.friends_waiting),
    rewards: /** @type {Reward[]} */ (value.rewards.map(item => ({ state: item.state, amount_cents: item.amount_cents, expires_at: item.expires_at }))),
  };
}
