// Technician membership (docs/MEMBERSHIP.md): a 6-month trial, then needed to be sent new jobs.
// The database owns the rules; this checks what is shown.

export const MEMBERSHIP_PRICE_CENTS = 9900; // the same as care_membership_price_cents() in the database; the tests compare them
export const MEMBERSHIP_STATES = Object.freeze(['trial', 'staying', 'member', 'finished']);
export const MEMBERSHIP_ACTIONS = Object.freeze(['stay', 'stop']);
const WARN_DAYS = 60;

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const count = value => Number.isSafeInteger(value) && value >= 0;

/** @returns {{ jobs_sent: number, jobs_quoted: number, jobs_won: number, value_cents: number }} */
function readResults(value) {
  if (!object(value) || ![value.jobs_sent, value.jobs_quoted, value.jobs_won, value.value_cents].every(count)) throw new Error('Unsupported membership results');
  return { jobs_sent: value.jobs_sent, jobs_quoted: value.jobs_quoted, jobs_won: value.jobs_won, value_cents: value.value_cents };
}

/**
 * @typedef {'trial' | 'staying' | 'member' | 'finished'} MembershipState
 * @param {any} value
 */
export function readMembership(value) {
  if (!object(value) || typeof value.required !== 'boolean' || !MEMBERSHIP_STATES.includes(value.state) ||
    ![value.started_at, value.trial_until].every(time) || !count(value.price_cents) || !value.price_cents) throw new Error('Unsupported membership');
  return {
    /** Off while Skycar can't take payments: everyone keeps getting jobs. */
    required: /** @type {boolean} */ (value.required),
    state: /** @type {MembershipState} */ (value.state),
    started_at: /** @type {string} */ (value.started_at),
    trial_until: /** @type {string} */ (value.trial_until),
    price_cents: /** @type {number} */ (value.price_cents),
    results: readResults(value.results),
  };
}

/** @param {any} value */
export function readMemberships(value) {
  if (!Array.isArray(value)) throw new Error('Unsupported memberships');
  return value.map(item => {
    if (!object(item) || typeof item.expert_id !== 'string' || typeof item.business_name !== 'string') throw new Error('Unsupported memberships');
    return { expert_id: item.expert_id, business_name: item.business_name, ...readMembership(item) };
  });
}

/**
 * How far through the 6-month trial a technician is.
 * @param {{ started_at: string, trial_until: string }} membership
 */
export function trialProgress({ started_at, trial_until }, now = Date.now()) {
  const start = Date.parse(started_at), end = Date.parse(trial_until);
  return { daysLeft: Math.max(0, Math.ceil((end - now) / 86_400_000)), percent: Math.round(Math.min(1, Math.max(0, (now - start) / (end - start))) * 100) };
}

/** New jobs stop within 60 days unless they choose to stay. */
export const trialEndingSoon = (membership, now = Date.now()) => membership.required && membership.state === 'trial' &&
  trialProgress(membership, now).daysLeft <= WARN_DAYS;
