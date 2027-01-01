// Instant payouts (D-054, docs/INSTANT_PAYOUTS.md): what the technician is shown, checked before it is used.

/** `practice` works with Stripe's test keys only. `on` covers real payouts.
 * @param {Record<string, string | undefined>} env */
export function instantPayoutsOn(env) {
  if (env.INSTANT_PAYOUTS === 'practice') return Boolean(env.STRIPE_SECRET_KEY?.startsWith('sk_test_'));
  return env.INSTANT_PAYOUTS === 'on';
}

/** The technician's fee in hundredths of a percent: 100 is 1% of what leaves their balance, the same as Stripe charges Skycar. */
export const INSTANT_FEE_BPS = 100;
/** Stripe's limits for one instant payout in Australia, in cents. */
export const INSTANT_MIN_CENTS = 50, INSTANT_MAX_CENTS = 999900;

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const cents = value => Number.isSafeInteger(value) && value >= 0;
function check(ok) { if (!ok) throw new Error('Unsupported instant payout'); }

/** @typedef {{ id: string, amount_cents: number, fee_cents: number, status: 'sending' | 'sent' | 'failed', at: string }} InstantPayout */

/** @param {any} value */
export function readInstantPayouts(value) {
  check(object(value) && typeof value.on === 'boolean');
  if (!value.on) return { on: /** @type {const} */ (false) };
  const { state, offer, recent } = value;
  check(['ready', 'empty', 'sending', 'no_destination', 'not_available'].includes(state) && typeof value.top === 'boolean' && Number.isFinite(value.fee_percent) && Array.isArray(recent));
  check((state === 'ready') === object(offer));
  if (offer) check(cents(offer.gross_cents) && cents(offer.fee_cents) && offer.fee_cents < offer.gross_cents && ['paid', 'free', 'redo'].includes(offer.kind)
    && ['card', 'bank_account'].includes(offer.to?.type) && /^\d{2,4}$/.test(offer.to?.last4));
  check(recent.every(item => object(item) && typeof item.id === 'string' && cents(item.amount_cents) && cents(item.fee_cents)
    && ['sending', 'sent', 'failed'].includes(item.status) && Number.isFinite(Date.parse(item.at))));
  return {
    on: /** @type {const} */ (true), state: /** @type {'ready' | 'empty' | 'sending' | 'no_destination' | 'not_available'} */ (state),
    top: /** @type {boolean} */ (value.top), fee_percent: /** @type {number} */ (value.fee_percent),
    offer: /** @type {{ gross_cents: number, fee_cents: number, kind: 'paid' | 'free' | 'redo', to: { type: 'card' | 'bank_account', last4: string } } | null} */ (offer ?? null),
    recent: /** @type {InstantPayout[]} */ (recent),
  };
}
