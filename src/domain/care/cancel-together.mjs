// The customer and the technician agree to cancel a paid job, and the customer is refunded in full straight away (D-028).

/** `AGREED_REFUNDS=practice` works with Stripe's test keys only. `on` sends real refunds without staff.
 * @param {Record<string, string | undefined>} env */
export function agreedRefundsOn(env) {
  return env.AGREED_REFUNDS === 'on' || (env.AGREED_REFUNDS === 'practice' && Boolean(env.STRIPE_SECRET_KEY?.startsWith('sk_test_')));
}

/** Fixed reasons: they are shown to the other person, so they can't carry a phone number or email address. */
export const CANCEL_REASONS = Object.freeze({
  extra_work: 'The job can’t be done properly without the extra work',
  not_possible: 'The job can’t be done as quoted',
  time: 'The time doesn’t work any more',
  not_needed: 'The work isn’t needed any more',
  other: 'Another reason',
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const uuid = value => typeof value === 'string' && UUID.test(value);

/** The app of the person who asks makes up the id, so a repeated `offer` is saved once.
 * @returns {{ action: 'offer', id: string, reason: string } | { action: 'agree' | 'end', id: string }} */
export function readCancelCommand(value) {
  if (!record(value) || !uuid(value.id) || !(value.action === 'offer'
    ? Object.keys(value).length === 3 && typeof value.reason === 'string' && Object.hasOwn(CANCEL_REASONS, value.reason)
    : ['agree', 'end'].includes(value.action) && Object.keys(value).length === 2)) throw new Error('Unsupported cancel command');
  return value;
}

/** @typedef {{ id: string, by: 'customer' | 'technician', reason: keyof typeof CANCEL_REASONS, status: 'open' | 'agreed' | 'declined' | 'withdrawn' | 'closed' }} CancelOffer */

/** `possible`: they can agree to cancel now. `offer`: the latest question, if any. Null while this is switched off.
 * @returns {{ possible: boolean, offer: CancelOffer | null } | null} */
export function readCancelView(value) {
  if (value === undefined || value === null) return null;
  const offer = record(value) ? value.offer : undefined;
  if (!record(value) || typeof value.possible !== 'boolean' || !(offer === null || (record(offer) && uuid(offer.id) && ['customer', 'technician'].includes(offer.by)
    && Object.hasOwn(CANCEL_REASONS, offer.reason) && ['open', 'agreed', 'declined', 'withdrawn', 'closed'].includes(offer.status)))) throw new Error('Unsupported cancel view');
  return value;
}
