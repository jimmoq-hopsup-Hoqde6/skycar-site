// Preferred technician membership (docs/MEMBERSHIP.md). The database owns the rules; this checks what is shown.

export const MEMBERSHIP_STATES = Object.freeze(['none', 'requested', 'declined', 'free', 'continuing', 'ended']);
export const MEMBERSHIP_ACTIONS = Object.freeze(['ask', 'ask_paid', 'keep', 'stop', 'leave']);
export const MEMBERSHIP_DECISIONS = Object.freeze(['approve', 'decline', 'give', 'end']);
const REMIND_DAYS = 30;

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const time = value => value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));
const count = value => Number.isSafeInteger(value) && value >= 0;

/** @returns {{ jobs_sent: number, jobs_quoted: number, jobs_won: number, value_cents: number }} */
function readResults(value) {
  if (!object(value) || ![value.jobs_sent, value.jobs_quoted, value.jobs_won, value.value_cents].every(count)) throw new Error('Unsupported membership results');
  return { jobs_sent: value.jobs_sent, jobs_quoted: value.jobs_quoted, jobs_won: value.jobs_won, value_cents: value.value_cents };
}

/**
 * @typedef {'none' | 'requested' | 'declined' | 'free' | 'continuing' | 'ended'} MembershipState
 * @param {any} value
 */
export function readMembership(value) {
  if (!object(value) || !MEMBERSHIP_STATES.includes(value.state) || ![value.requested_at, value.joined_at, value.free_until].every(time) ||
    !(value.agreed_price_cents === null || (count(value.agreed_price_cents) && value.agreed_price_cents > 0)) || !count(value.price_cents) || !value.price_cents ||
    (['free', 'continuing', 'ended'].includes(value.state) && !(value.joined_at && value.free_until))) throw new Error('Unsupported membership');
  return {
    state: /** @type {MembershipState} */ (value.state),
    requested_at: /** @type {string | null} */ (value.requested_at),
    joined_at: /** @type {string | null} */ (value.joined_at),
    free_until: /** @type {string | null} */ (value.free_until),
    agreed_price_cents: /** @type {number | null} */ (value.agreed_price_cents),
    price_cents: /** @type {number} */ (value.price_cents),
    results: readResults(value.results),
    member_results: value.member_results === null ? null : readResults(value.member_results),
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

/** The free months are over, so coming back means agreeing to the monthly price. */
export const freeMonthsUsed = (membership, now = Date.now()) => membership.free_until !== null && Date.parse(membership.free_until) <= now;

/** The free months end within 30 days and the technician hasn't chosen to stay. */
export const membershipEndingSoon = (membership, now = Date.now()) => membership.state === 'free' && membership.agreed_price_cents === null &&
  Date.parse(membership.free_until) - now <= REMIND_DAYS * 86_400_000;

/**
 * How far through the 6-month trial a member is.
 * @param {{ joined_at: string | null, free_until: string | null }} membership
 */
export function trialProgress({ joined_at, free_until }, now = Date.now()) {
  const start = Date.parse(joined_at ?? ''), end = Date.parse(free_until ?? '');
  return { daysLeft: Math.max(0, Math.ceil((end - now) / 86_400_000)), percent: Math.round(Math.min(1, Math.max(0, (now - start) / (end - start))) * 100) };
}
