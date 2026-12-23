// Stripe webhook handling (#54, #196 review). Two endpoints, each with its own signing secret:
//   'platform' — events on Skycar's own account: Checkout payments (and refunds, D-014).
//   'connect'  — events on technicians' connected accounts: only account.updated, for that same account.
// The verified source decides what an event may change. An event from the other source, an event carrying
// a connected-account context on the platform endpoint, or an event in the wrong mode (test vs live)
// changes nothing. Handlers are injected so the routing is unit tested.
import { verifyStripeEvent, paidCareCheckout, refundActivityPaymentIntent } from './stripe-core.mjs';
import { paidVoucherCheckout } from '../vouchers/voucher-core.mjs';

const PLATFORM_CHECKOUT = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded']);
// Refund changes on Skycar's own charges, including refunds made in the Stripe dashboard (D-014).
const REFUND_ACTIVITY = new Set(['charge.refunded', 'refund.created', 'refund.updated', 'refund.failed']);

// Returns the HTTP status for Stripe. 2xx means "handled or deliberately ignored" (Stripe stops retrying).
export async function handleStripeWebhook({ raw, signature, source, secret, expectLive, handlers }) {
  if (!secret) return 503;
  const event = verifyStripeEvent(raw, signature, secret);
  if (!event) return 400;
  if (event.livemode !== expectLive) return 200;
  const object = event.data.object;
  if (source === 'platform') {
    // Skycar's own payments never carry a connected-account context.
    if (event.account !== undefined && event.account !== null) return 200;
    if (PLATFORM_CHECKOUT.has(event.type)) {
      if (object?.livemode !== expectLive) return 200;
      const paid = paidCareCheckout(object), voucher = paid ? null : paidVoucherCheckout(object);
      if (paid) await handlers.checkoutPaid(paid);
      else if (voucher && handlers.voucherPaid) await handlers.voucherPaid(voucher);
      return 200;
    }
    if (REFUND_ACTIVITY.has(event.type) && handlers.refundActivity) {
      const intent = refundActivityPaymentIntent(object);
      if (!intent || (object.livemode !== undefined && object.livemode !== expectLive)) return 200;
      await handlers.refundActivity(intent);
      return 200;
    }
    return 200;
  }
  if (source === 'connect') {
    if (event.type !== 'account.updated' || typeof event.account !== 'string' || object?.object !== 'account' || object.id !== event.account) return 200;
    await handlers.accountUpdated(object);
    return 200;
  }
  return 400;
}
