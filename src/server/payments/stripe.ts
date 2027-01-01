import 'server-only';
// Minimal Stripe REST client for Care checkout (#54). Server only: uses STRIPE_SECRET_KEY.
import { getPublicEnvironment } from '@/server/env';
import { careCheckoutParams, stripeFailureLog, stripeSecretKey, stripeForm, technicianAccountParams, technicianTransferParams } from './stripe-core.mjs';
import { voucherCheckoutParams } from '@/server/vouchers/voucher-core.mjs';

export class StripeRequestError extends Error {
  constructor(readonly status: number) { super(`Stripe request failed (${status})`); }
}

type CheckoutSession = { id: string; client_secret?: string | null; status?: string | null; [key: string]: unknown };

// Stripe's v2 endpoints take JSON and must name an API version. The v1 calls keep the account's own version.
const STRIPE_V2_VERSION = '2026-12-16.endive';

async function stripe<T>(method: 'GET' | 'POST', path: string, params?: Record<string, unknown>, idempotencyKey?: string, api: 'v1' | 'v2' = 'v1', account?: string): Promise<T> {
  const key = stripeSecretKey(process.env.STRIPE_SECRET_KEY, getPublicEnvironment());
  const body = params ? (api === 'v2' ? JSON.stringify(params) : stripeForm(params)) : undefined;
  const response = await fetch(`https://api.stripe.com/${api}/${path}${method === 'GET' && body ? `?${body}` : ''}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(method === 'POST' ? { 'Content-Type': api === 'v2' ? 'application/json' : 'application/x-www-form-urlencoded' } : {}),
      ...(api === 'v2' ? { 'Stripe-Version': STRIPE_V2_VERSION } : {}),
      // Acts on a technician's own Stripe account instead of Skycar's.
      ...(account ? { 'Stripe-Account': account } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: method === 'POST' ? body : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    // Callers show a general message, so record why Stripe refused: otherwise a missing Stripe setting is invisible.
    console.error(JSON.stringify(stripeFailureLog({
      method, path, status: response.status, requestId: response.headers.get('request-id'), body: await response.json().catch(() => null),
    })));
    throw new StripeRequestError(response.status);
  }
  return response.json() as Promise<T>;
}

// An embedded Checkout Session for one Care payment. Card, Apple Pay and Google Pay come from the
// payment methods switched on in the Stripe dashboard (no payment_method_types here).
export function createCareCheckoutSession(input: {
  paymentId: string; journeyId: string; amountCents: number; description: string; returnUrl: string; customerEmail?: string;
}) {
  return stripe<CheckoutSession>('POST', 'checkout/sessions', careCheckoutParams(input), `care-checkout:${input.paymentId}:${crypto.randomUUID()}`);
}

// Gift vouchers: the buyer pays Skycar, the same way as a booking.
export function createVoucherCheckoutSession(input: { voucherId: string; amountCents: number; returnUrl: string; buyerEmail: string }) {
  return stripe<CheckoutSession>('POST', 'checkout/sessions', voucherCheckoutParams(input), `voucher-checkout:${input.voucherId}`);
}

export function retrieveCheckoutSession(id: string) {
  return stripe<CheckoutSession>('GET', `checkout/sessions/${encodeURIComponent(id)}`);
}

// Best effort: an open session the customer abandoned should not be payable alongside a new one.
export async function expireCheckoutSession(id: string) {
  try { await stripe<CheckoutSession>('POST', `checkout/sessions/${encodeURIComponent(id)}/expire`); } catch { /* already complete or expired */ }
}

type StripeAccount = { id: string; object: string; [key: string]: unknown };

// D-013: technician payouts through Stripe Connect. New platforms can only create accounts with Accounts v2
// (POST /v1/accounts answers 400). The account then works with the v1 calls below and still sends v1
// account.updated events: https://docs.stripe.com/connect/accounts-v2/account-creation
export function createTechnicianAccount(input: { expertId: string; email: string }) {
  return stripe<{ id: string }>('POST', 'core/accounts', technicianAccountParams(input), `care-payout-account-v2:${input.expertId}`, 'v2');
}

export function createAccountOnboardingLink(input: { account: string; returnUrl: string; refreshUrl: string }) {
  return stripe<{ url: string }>('POST', 'account_links', {
    account: input.account, return_url: input.returnUrl, refresh_url: input.refreshUrl, type: 'account_onboarding',
  });
}

export function retrieveAccount(id: string) {
  return stripe<StripeAccount>('GET', `accounts/${encodeURIComponent(id)}`);
}

export function retrievePaymentIntent(id: string) {
  return stripe<{ id: string; status: string; latest_charge: string | { id: string } | null }>('GET', `payment_intents/${encodeURIComponent(id)}`);
}

export function createTechnicianTransfer(input: { payoutId: string; journeyId: string; amountCents: number; destination: string; sourceCharge?: string; refusals: number }) {
  // A new key only after Skycar is certain the last one made no transfer: Stripe repeats a refusal for a day.
  return stripe<{ id: string }>('POST', 'transfers', technicianTransferParams(input), `care-payout:${input.payoutId}${input.refusals ? `:${input.refusals}` : ''}`);
}

// D-014: full refund of a held Care payment. One idempotency key per approved attempt (review of #197):
// retries of the same attempt never refund twice, and a new approval after a failure is a new request.
export function createFullRefund(input: { paymentId: string; journeyId: string; paymentIntent: string; attemptId: string }) {
  return stripe<StripeRefund>('POST', 'refunds', {
    payment_intent: input.paymentIntent,
    reason: 'requested_by_customer',
    metadata: { skycar_payment_id: input.paymentId, skycar_journey_id: input.journeyId, skycar_refund_attempt: input.attemptId },
  }, `care-refund:${input.paymentId}:${input.attemptId}`);
}

/** The 24-hour extra goes back when the work didn't start in time (D-047). Once per booking, so the key never changes. */
export function createRushRefund(input: { paymentId: string; journeyId: string; paymentIntent: string; amountCents: number }) {
  return stripe<StripeRefund>('POST', 'refunds', {
    payment_intent: input.paymentIntent, amount: input.amountCents, reason: 'requested_by_customer',
    metadata: { skycar_payment_id: input.paymentId, skycar_journey_id: input.journeyId, skycar_rush: input.journeyId },
  }, `care-rush-refund:${input.paymentId}`);
}

type StripeRefund = { id: string; status: string; amount: number; payment_intent: string | null; metadata?: Record<string, string> };
export function retrieveRefund(id: string) {
  return stripe<StripeRefund>('GET', `refunds/${encodeURIComponent(id)}`);
}
// All refunds for a payment intent (Care payments have at most a handful).
export async function listRefunds(paymentIntent: string) {
  const page = await stripe<{ data: StripeRefund[] }>('GET', 'refunds', { payment_intent: paymentIntent, limit: 100 });
  if (!Array.isArray(page?.data)) throw new StripeRequestError(502);
  return page.data;
}

// The transfer already made for a payout, if any, for reconciling an unresolved dispatch (review of #197).
// Throws when Stripe cannot be read, so the payout stays 'sending'.
export async function findTechnicianTransfer(input: { payoutId: string; journeyId: string }) {
  const page = await stripe<{ data: { id: string; metadata?: Record<string, string> }[]; has_more?: boolean }>('GET', 'transfers', {
    transfer_group: `care-journey-${input.journeyId}`, limit: 100,
  });
  if (!Array.isArray(page?.data) || page.has_more) throw new StripeRequestError(502);
  return page.data.find(transfer => transfer?.metadata?.skycar_payout_id === input.payoutId) ?? null;
}

// Full refund of an unused gift voucher. No fixed idempotency key: Stripe would replay an earlier refusal for a
// day, and it already refuses to refund the same payment twice.
export function createVoucherRefund(input: { voucherId: string; paymentIntent: string }) {
  return stripe<StripeRefund>('POST', 'refunds', {
    payment_intent: input.paymentIntent, reason: 'requested_by_customer', metadata: { skycar_voucher_id: input.voucherId },
  });
}

// D-054: instant payouts from a technician's own Stripe balance to their debit card or bank account.
export function retrieveTechnicianBalance(account: string) {
  return stripe<{ instant_available?: { currency: string; amount: number }[] }>('GET', 'balance', undefined, undefined, 'v1', account);
}

export async function listTechnicianDestinations(account: string) {
  const page = await stripe<{ data: unknown[] }>('GET', `accounts/${encodeURIComponent(account)}/external_accounts`, { limit: 100 });
  if (!Array.isArray(page?.data)) throw new StripeRequestError(502);
  return page.data;
}

export function createInstantPayout(input: { id: string; account: string; amountCents: number; destination: string }) {
  return stripe<{ id: string }>('POST', 'payouts', {
    amount: input.amountCents, currency: 'aud', method: 'instant', destination: input.destination, metadata: { skycar_instant_payout_id: input.id },
  }, `care-instant:${input.id}`, 'v1', input.account);
}

/** The payout Stripe already has for this tap, if any. Throws when Stripe can't say for certain. */
export async function findInstantPayout(input: { id: string; account: string; since: string }) {
  const page = await stripe<{ data: { id: string; metadata?: Record<string, string> }[]; has_more?: boolean }>('GET', 'payouts', {
    created: { gte: Math.floor(Date.parse(input.since) / 1000) - 300 }, limit: 100,
  }, undefined, 'v1', input.account);
  if (!Array.isArray(page?.data)) throw new StripeRequestError(502);
  const found = page.data.find(payout => payout?.metadata?.skycar_instant_payout_id === input.id);
  if (!found && page.has_more) throw new StripeRequestError(502);
  return found ?? null;
}

const instantFeeGroup = (id: string) => `care-instant-fee-${id}`;
type FeePayment = { id: string; status: string };
/** Skycar's fee, taken from the technician's Stripe balance: https://docs.stripe.com/connect/account-debits */
export function chargeInstantFee(input: { id: string; account: string; amountCents: number }) {
  return stripe<FeePayment>('POST', 'charges', {
    amount: input.amountCents, currency: 'aud', source: input.account, description: 'Skycar instant payout fee',
    transfer_group: instantFeeGroup(input.id), metadata: { skycar_instant_payout_id: input.id },
  }, `care-instant-fee:${input.id}`);
}
export async function findInstantFee(id: string) {
  const page = await stripe<{ data: FeePayment[] }>('GET', 'charges', { transfer_group: instantFeeGroup(id), limit: 100 });
  if (!Array.isArray(page?.data)) throw new StripeRequestError(502);
  return page.data.find(payment => payment?.status === 'succeeded') ?? null;
}

/** A one-time link to the technician's own Stripe page, where they can add a debit card. */
export function createTechnicianLoginLink(account: string) {
  return stripe<{ url: string }>('POST', `accounts/${encodeURIComponent(account)}/login_links`, {});
}
