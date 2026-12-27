import { paidCareCheckout } from './stripe-core.mjs';

/**
 * Closes an earlier checkout before a new one opens. Stripe refuses to close a checkout that was already paid, for
 * example when the customer lost signal on the way back to Skycar. That payment must be recorded, never taken again.
 * Returns the paid checkout, or null once Stripe says the earlier one can no longer be paid. Throws while that is unclear.
 */
export async function closeCheckout(id, { expire, retrieve }) {
  await expire(id);
  const session = await retrieve(id), paid = paidCareCheckout(session);
  if (paid) return paid;
  if (session.status !== 'expired') throw new Error('CHECKOUT_STILL_OPEN');
  return null;
}
