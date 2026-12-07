// Payment rules for a journey (#54). Database and Stripe are passed in, so the rules are unit tested.
import { StripeError, platformFeeCents } from './stripe.mjs';
import { technicianShareCents } from '../../domain/care/service-fee.mjs';

export class PaymentError extends Error {
  constructor(code) { super(code); this.code = code; }
}

const PAYABLE_STATES = new Set(['scheduled', 'in_progress', 'completed']);
const SERVICE = { repair: 'Scratch and dent repair', cleaning: 'Car cleaning' };

// mode 'included' (default): the quote the customer saw already contains Skycar's fee, so they pay
//   exactly that total; the technician gets the full price they entered (total / 1.15).
// mode 'commission': the customer pays the quote; Skycar keeps feeBps of it.
// mode 'customer_fee': the customer pays the quote plus feeBps on top; the technician gets the full quote.
export function priceFor(quoteCents, { feeBps, mode }) {
  if (mode === 'included') {
    let technician;
    try { technician = technicianShareCents(quoteCents, feeBps); } catch { throw new PaymentError('FEE_CONFIG_INVALID'); }
    return { amountCents: quoteCents, platformFeeCents: quoteCents - technician, technicianCents: technician, serviceFeeCents: 0 };
  }
  if (mode !== 'commission' && mode !== 'customer_fee') throw new PaymentError('FEE_CONFIG_INVALID');
  const fee = platformFeeCents(quoteCents, feeBps);
  return mode === 'commission'
    ? { amountCents: quoteCents, platformFeeCents: fee, technicianCents: quoteCents - fee, serviceFeeCents: 0 }
    : { amountCents: quoteCents + fee, platformFeeCents: fee, technicianCents: quoteCents, serviceFeeCents: fee };
}

// What the customer's booking page shows.
export async function paymentStatus({ store, journeyId, config }) {
  const journey = await store.journey(journeyId);
  if (!journey) throw new PaymentError('NOT_FOUND');
  const paid = await store.paidPayment(journeyId);
  if (paid) return { status: paid.status === 'released' ? 'released' : paid.status === 'refunded' ? 'refunded' : 'paid', amount_cents: paid.amount_cents, paid_at: paid.paid_at };
  if (!PAYABLE_STATES.has(journey.state) || !journey.quote) return { status: 'not_due' };
  const price = priceFor(journey.quote.total_price_cents, config);
  const account = journey.expert_id ? await store.payoutAccount(journey.expert_id) : null;
  if (!account?.payouts_enabled) return { status: 'unavailable', amount_cents: price.amountCents, service_fee_cents: price.serviceFeeCents };
  return { status: 'due', amount_cents: price.amountCents, service_fee_cents: price.serviceFeeCents };
}

// Start (or resume) an embedded checkout. Returns the client secret for Stripe.js.
export async function startCheckout({ store, stripe, journeyId, config, returnUrl, customerEmail = null, now = Date.now() }) {
  const journey = await store.journey(journeyId);
  if (!journey) throw new PaymentError('NOT_FOUND');
  if (await store.paidPayment(journeyId)) throw new PaymentError('ALREADY_PAID');
  if (!PAYABLE_STATES.has(journey.state) || !journey.quote || !journey.expert_id) throw new PaymentError('NOT_DUE');
  const account = await store.payoutAccount(journey.expert_id);
  if (!account?.payouts_enabled) throw new PaymentError('PAYOUTS_NOT_READY');
  const price = priceFor(journey.quote.total_price_cents, config);

  const open = await store.openPayment(journeyId);
  if (open) {
    const session = await stripe.retrieveCheckoutSession(open.stripe_checkout_session_id);
    if (session.status === 'complete') throw new PaymentError('PAYMENT_PROCESSING');
    const sameTerms = open.quote_id === journey.quote.id && open.amount_cents === price.amountCents && open.stripe_account_id === account.stripe_account_id;
    if (session.status === 'open' && sameTerms && session.client_secret && new Date(open.session_expires_at).getTime() > now + 5 * 60 * 1000) {
      return { clientSecret: session.client_secret };
    }
    // Close the old checkout at Stripe first, so it can never be paid alongside the new one.
    if (session.status === 'open') {
      const closed = await stripe.expireCheckoutSession(open.stripe_checkout_session_id);
      if (closed.status === 'complete') throw new PaymentError('PAYMENT_PROCESSING');
    }
    await store.expirePayment(open.id);
  }

  const attempt = (await store.paymentCount(journeyId)) + 1;
  const expiresAt = Math.floor(now / 1000) + 60 * 60;
  const description = `${SERVICE[journey.service] ?? 'Skycar service'} — Skycar`;
  const session = await stripe.createEmbeddedCheckout({
    journeyId, quoteId: journey.quote.id, amountCents: price.amountCents, platformFeeCents: price.platformFeeCents,
    destination: account.stripe_account_id, description, returnUrl, customerEmail, expiresAt,
  }, `skycar-checkout-${journeyId}-${journey.quote.id}-${attempt}`);
  if (typeof session.id !== 'string' || typeof session.client_secret !== 'string') throw new PaymentError('UNAVAILABLE');
  await store.insertPayment({
    journey_id: journeyId, quote_id: journey.quote.id, expert_id: journey.expert_id, stripe_account_id: account.stripe_account_id,
    amount_cents: price.amountCents, platform_fee_cents: price.platformFeeCents, technician_cents: price.technicianCents, stripe_checkout_session_id: session.id,
    session_expires_at: new Date(expiresAt * 1000).toISOString(),
  });
  return { clientSecret: session.client_secret };
}

// Apply one verified webhook event. Returns what happened, for logging.
// Every step is safe to repeat, and the event is recorded only after it was applied, so a failure
// part-way is retried by Stripe instead of being skipped as a duplicate.
export async function handleStripeEvent({ store, event }) {
  if (await store.seenEvent(event.id)) return 'duplicate';
  const outcome = await applyStripeEvent(store, event);
  await store.recordEvent(event.id, event.type);
  return outcome;
}

async function applyStripeEvent(store, event) {
  const object = event.data?.object ?? {};
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    if (object.payment_status !== 'paid') return 'not_paid_yet';
    const payment = await store.paymentBySession(object.id);
    if (!payment) return 'unknown_session';
    if (payment.status === 'paid') return 'already_paid';
    if (object.amount_total !== payment.amount_cents || object.currency !== 'aud') return 'amount_mismatch';
    await store.markPaid(payment.id, typeof object.payment_intent === 'string' ? object.payment_intent : null);
    return 'paid';
  }
  if (event.type === 'checkout.session.expired') {
    const payment = await store.paymentBySession(object.id);
    if (payment?.status === 'open') { await store.expirePayment(payment.id); return 'expired'; }
    return 'ignored';
  }
  if (event.type === 'charge.refunded') {
    if (object.refunded !== true || typeof object.payment_intent !== 'string') return 'partial_refund_ignored';
    // A refund after release also needs the transfer reversed in Stripe; operations does that by hand.
    return (await store.markRefunded(object.payment_intent)) ? 'refunded' : 'ignored';
  }
  if (event.type === 'account.updated') {
    return (await store.updatePayoutAccount(object.id, {
      details_submitted: object.details_submitted === true,
      charges_enabled: object.charges_enabled === true,
      payouts_enabled: object.payouts_enabled === true,
    })) ? 'account_updated' : 'ignored';
  }
  return 'ignored';
}

// Technician payout setup: create their connected account once, then send them to Stripe's form.
export async function payoutOnboardingLink({ store, stripe, expert, email, refreshUrl, returnUrl }) {
  let account = await store.payoutAccount(expert.id);
  if (!account) {
    const created = await stripe.createExpressAccount({ email, businessName: expert.business_name, expertId: expert.id }, `skycar-connect-${expert.id}`);
    if (typeof created.id !== 'string') throw new PaymentError('UNAVAILABLE');
    account = await store.insertPayoutAccount(expert.id, created.id);
  }
  const link = account.details_submitted && account.payouts_enabled
    ? await stripe.createLoginLink(account.stripe_account_id)
    : await stripe.createAccountLink({ account: account.stripe_account_id, refreshUrl, returnUrl });
  if (typeof link.url !== 'string' || !link.url.startsWith('https://')) throw new PaymentError('UNAVAILABLE');
  return { url: link.url };
}

export async function payoutStatus({ store, stripe, expertId }) {
  const account = await store.payoutAccount(expertId);
  if (!account) return { status: 'not_started' };
  if (!(account.charges_enabled && account.payouts_enabled)) {
    // Refresh from Stripe in case a webhook was missed.
    try {
      const live = await stripe.retrieveAccount(account.stripe_account_id);
      const fields = { details_submitted: live.details_submitted === true, charges_enabled: live.charges_enabled === true, payouts_enabled: live.payouts_enabled === true };
      await store.updatePayoutAccount(account.stripe_account_id, fields);
      Object.assign(account, fields);
    } catch (error) { if (!(error instanceof StripeError)) throw error; }
  }
  if (account.charges_enabled && account.payouts_enabled) return { status: 'ready' };
  return { status: account.details_submitted ? 'in_review' : 'incomplete' };
}

// Release the technician's share once the job is done AND the customer has reviewed and confirmed the
// work. Safe to call repeatedly: it does nothing unless the money is still held and the review is
// confirmed, and the transfer carries an idempotency key per payment.
export async function releasePayment({ store, stripe, journeyId }) {
  const journey = await store.journey(journeyId);
  if (!journey) return 'not_found';
  const payment = await store.paidPayment(journeyId);
  if (!payment || payment.status !== 'paid') return payment?.status === 'released' ? 'already_released' : 'nothing_held';
  if (journey.state !== 'completed' || journey.completion_review_state !== 'confirmed') return 'awaiting_customer_review';
  let charge = payment.stripe_charge_id;
  if (!charge) {
    const intent = await stripe.retrievePaymentIntent(payment.stripe_payment_intent_id);
    charge = typeof intent.latest_charge === 'string' ? intent.latest_charge : intent.latest_charge?.id;
    if (typeof charge !== 'string') throw new PaymentError('UNAVAILABLE');
  }
  const transfer = await stripe.createTransfer({
    amountCents: payment.technician_cents, destination: payment.stripe_account_id, sourceCharge: charge, journeyId, paymentId: payment.id,
  }, `skycar-release-${payment.id}`);
  if (typeof transfer.id !== 'string') throw new PaymentError('UNAVAILABLE');
  await store.markReleased(payment.id, transfer.id, charge);
  return 'released';
}
