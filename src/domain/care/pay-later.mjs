// Paying a bigger job over time with Zip (D-049, docs/PAY_LATER.md). Zip pays Skycar in full at booking and the customer
// repays Zip, so Skycar holds, releases and refunds the money exactly like a card payment.

/** Stripe's names for the pay-later services it offers in Australia. Zip is the only one Skycar uses. */
export const PAY_LATER_METHODS = Object.freeze(['afterpay_clearpay', 'klarna', 'zip']);
const USED = 'zip';
const DEFAULT_FROM_DOLLARS = 1000;
// Zip wants the work done within 60 days of paying. This leaves room to move the booking.
const LATEST_DAYS = 45;

/** Null while it is off. `PAY_LATER=practice` works with Stripe's test keys only. `on` covers real payments too.
 * `PAY_LATER_FROM` is the smallest job in whole dollars.
 * @param {Record<string, string | undefined>} env @returns {{ from_cents: number } | null} */
export function payLaterRules(env) {
  const on = env.PAY_LATER === 'on' || (env.PAY_LATER === 'practice' && Boolean(env.STRIPE_SECRET_KEY?.startsWith('sk_test_')));
  const from = env.PAY_LATER_FROM?.trim() || String(DEFAULT_FROM_DOLLARS);
  // A mistyped amount switches it off rather than offering it on every job.
  return on && /^[1-9]\d{0,4}$/.test(from) ? { from_cents: Number(from) * 100 } : null;
}

/** Whether this booking can be paid over time. `cents`: what is left to pay after any voucher or discount.
 * @param {Record<string, string | undefined>} env @param {{ cents: number, endsAt: string | null | undefined }} booking */
export function payLaterOffered(env, { cents, endsAt }, now = Date.now()) {
  const rules = payLaterRules(env);
  return Boolean(rules && cents >= rules.from_cents && endsAt && Date.parse(endsAt) <= now + LATEST_DAYS * 86400000);
}

/** Pay-later services that Stripe must leave out of a checkout. Stripe shows every service switched on in its dashboard, so a
 * checkout names the ones it doesn't want. With practice payments and the setting blank, the checkout is left as it was.
 * @param {Record<string, string | undefined>} env @returns {string[] | undefined} */
export function payLaterExcluded(env, offered = false) {
  if (offered) return PAY_LATER_METHODS.filter(method => method !== USED);
  return env.PAY_LATER?.trim() || /^(sk|rk)_live_/.test(env.STRIPE_SECRET_KEY?.trim() ?? '') ? [...PAY_LATER_METHODS] : undefined;
}

/** The pay-later service behind a Stripe PaymentIntent (with `latest_charge.balance_transaction` expanded) and what it cost
 * Skycar, or null for a card. @returns {{ method: string, fee_cents: number | null } | null} */
export function payLaterUsed(intent) {
  const charge = intent?.latest_charge, method = charge?.payment_method_details?.type;
  if (!PAY_LATER_METHODS.includes(method)) return null;
  const fee = charge.balance_transaction?.fee;
  return { method, fee_cents: Number.isSafeInteger(fee) && fee >= 0 ? fee : null };
}
