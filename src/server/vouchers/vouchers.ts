import 'server-only';
import { requireStaffStep } from '@/server/auth/staff-step';
// Gift vouchers (docs/GIFT_VOUCHERS.md): Stripe and database wiring for the voucher pages and the webhook.
import { after } from 'next/server';
import { readStaffVouchers, readVoucher, readVoucherOrder } from '@/domain/vouchers/voucher.mjs';
import { isDefinitiveStripeFailure } from '@/server/care/refund-flow.mjs';
import { featureEnabled, getPublicEnvironment } from '@/server/env';
import { emailNotificationsEnabled, emailSender } from '@/server/notifications/run';
import { createVoucherCheckoutSession, createVoucherRefund, listRefunds, retrieveCheckoutSession } from '@/server/payments/stripe';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { newVoucherSecrets, paidVoucherCheckout, refundTotals, runVoucherRefund } from './voucher-core.mjs';
import { dispatchVoucherEmails } from './voucher-emails.mjs';
import { createVoucherHandlers, voucherFault } from './voucher-http.mjs';
import { createSupabaseServerClient } from '@/server/supabase/server';

type Order = NonNullable<ReturnType<typeof readVoucherOrder>['order']>;
type Paid = NonNullable<ReturnType<typeof paidVoucherCheckout>>;

// Vouchers can be sold. FEATURE_VOUCHERS alone lets a booking be paid with one; VOUCHER_SALES=on also opens the shop. On the live site they also need working emails: the emailed copy is how a buyer who
// closes the page gets their voucher back.
export function vouchersOnSale() {
  return featureEnabled('VOUCHERS') && process.env.VOUCHER_SALES === 'on' && featureEnabled('CARE') && (getPublicEnvironment() !== 'production' || emailNotificationsEnabled());
}

async function call(name: string, args: Record<string, unknown>) {
  const { data, error } = await createSupabaseTrustedServerClient().rpc(name, args);
  if (error) throw voucherFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return data;
}

async function staff() {
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) throw voucherFault('UNAUTHENTICATED');
  await requireStaffStep(session);
  return auth.data.user.id;
}

function appOrigin(request: Request) {
  const configured = process.env.SKYCAR_APP_ORIGIN;
  if (configured) return configured.replace(/\/$/, '');
  if (getPublicEnvironment() !== 'demo') throw voucherFault('UNAVAILABLE');
  return new URL(request.url).origin;
}

async function start(order: Order, request: Request) {
  const returnUrl = `${appOrigin(request)}/vouchers/view?checkout_session={CHECKOUT_SESSION_ID}`;
  const { code, token } = newVoucherSecrets();
  const voucherId = await call('care_voucher_create', { p_code: code, p_token: token, p_order: order }) as string;
  const session = await createVoucherCheckoutSession({ voucherId, amountCents: order.amount_cents, returnUrl, buyerEmail: order.buyer_email });
  if (typeof session.client_secret !== 'string') throw voucherFault('UNAVAILABLE');
  return session.client_secret;
}

// Shared by the webhook and the buyer's return, whichever comes first.
export async function recordPaidVoucher(paid: Paid) {
  const result = await call('care_voucher_mark_paid', {
    p_voucher: paid.voucherId, p_session: paid.sessionId, p_payment_intent: paid.paymentIntentId,
    p_amount_cents: paid.amountCents, p_currency: paid.currency, p_send_emails: emailNotificationsEnabled(),
  }) as string;
  if (result === 'paid') kickVoucherEmails();
  else console.error(JSON.stringify({ event: 'voucher_payment_needs_refund', reason: result, voucher_id: paid.voucherId, session: paid.sessionId, payment_intent: paid.paymentIntentId }));
  return result;
}

async function confirmReturn(sessionId: string) {
  const paid = paidVoucherCheckout(await retrieveCheckoutSession(sessionId));
  if (!paid) return { status: 'not_paid' as const };
  if (await recordPaidVoucher(paid) !== 'paid') return { status: 'needs_review' as const };
  return { status: 'paid' as const, token: await call('care_voucher_token', { p_session: sessionId }) as string };
}

async function refund(id: string, reason: string | null) {
  const actor = await staff();
  return runVoucherRefund({
    begin: async () => (await call('care_voucher_refund_begin', { p_voucher: id, p_actor: actor, p_reason: reason }) as { payment_intent: string; status: string }[])[0],
    listRefunds,
    createRefund: (paymentIntent: string) => createVoucherRefund({ voucherId: id, paymentIntent }),
    sync: syncRefund,
    isDefinitiveFailure: isDefinitiveStripeFailure,
  });
}

type Totals = ReturnType<typeof refundTotals>;
const syncRefund = (paymentIntent: string, totals: Totals, notCreated: boolean) => call('care_voucher_refund_sync', {
  p_payment_intent: paymentIntent, p_succeeded: totals.succeeded, p_pending: totals.pending, p_failed: totals.failed, p_not_created: notCreated,
}) as Promise<string>;

/** Refund news from Stripe. Returns 'unknown' when the payment was not for a voucher. */
export async function recordVoucherRefunds(paymentIntent: string) {
  return syncRefund(paymentIntent, refundTotals(await listRefunds(paymentIntent)), false);
}

export async function runVoucherEmails(limit = 10) {
  if (!emailNotificationsEnabled()) return { claimed: 0, sent: 0 };
  return dispatchVoucherEmails({
    claim: async (count: number) => (await call('care_claim_voucher_emails', { p_limit: count }) ?? []) as [],
    finish: (id: string, outcome: string, error: string | null) => call('care_finish_voucher_email', { p_id: id, p_outcome: outcome, p_error: error }),
    send: emailSender(), limit, baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '',
    log: (event: string, fields?: Record<string, unknown>) => console.warn(JSON.stringify({ event, ...fields })),
  });
}

function kickVoucherEmails() {
  if (!emailNotificationsEnabled()) return;
  after(async () => { try { await runVoucherEmails(); } catch { console.warn(JSON.stringify({ event: 'voucher_email_dispatch_failed' })); } });
}

export const voucherApi = createVoucherHandlers({
  onSale: vouchersOnSale, emailOn: emailNotificationsEnabled, start, confirmReturn,
  view: async (token: string) => { const data = await call('care_voucher_view', { p_token: token }); return data ? readVoucher(data) : null; },
  list: async (search: string | null) => readStaffVouchers(await call('care_list_vouchers', { p_actor: await staff(), p_search: search })),
  refund,
});
