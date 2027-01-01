import 'server-only';
import { INSTANT_FEE_BPS, instantPayoutsOn } from '@/domain/technician/instant-payout.mjs';
import {
  chargeInstantFee, createInstantPayout, createTechnicianLoginLink, findInstantFee, findInstantPayout, listTechnicianDestinations, retrieveTechnicianBalance,
} from '@/server/payments/stripe';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { feePercent, instantView, sendInstant, settleInstant } from './instant-payout.mjs';
import { expertFor, PayoutError, readAccount } from './payouts';
import { isDefinitiveStripeFailure } from './refund-flow.mjs';

type Row = { id: string; stripe_account_id: string; gross_cents: number; fee_cents: number; created_at: string };
type Send = { id: string; gross_cents: number; fee_cents: number };

async function setup(userId: string) {
  const db = createSupabaseTrustedServerClient();
  const expert = await expertFor(db, userId);
  const account = await readAccount(db, expert);
  if (!account?.payouts_enabled) throw new PayoutError('NOT_READY');
  const stripeAccount = account.stripe_account_id;
  const call = async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await db.rpc(name, args);
    if (error) throw new PayoutError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
    return data;
  };
  return {
    account: stripeAccount, now: () => Date.now(),
    log: (event: string, id: string) => console.error(JSON.stringify({ event, instant_payout_id: id })),
    open: () => call('care_instant_payouts_open', { p_expert: expert }),
    recent: () => call('care_instant_payouts_recent', { p_expert: expert }),
    terms: async (gross: number) => (await call('care_instant_payout_terms', { p_expert: expert, p_gross: gross, p_fee_bps: INSTANT_FEE_BPS }))[0],
    start: (input: Send) => call('care_instant_payout_start', { p_expert: expert, p_id: input.id, p_gross: input.gross_cents, p_fee: input.fee_cents, p_fee_bps: INSTANT_FEE_BPS }),
    record: (id: string, payout: string | null) => call('care_instant_payout_record', { p_id: id, p_payout: payout, p_sent: payout !== null }),
    feeCollected: (id: string, payment: string) => call('care_instant_payout_fee_collected', { p_id: id, p_payment: payment }),
    balance: () => retrieveTechnicianBalance(stripeAccount),
    destinations: () => listTechnicianDestinations(stripeAccount),
    createPayout: (input: Row & { amount_cents: number; destination: string }) => createInstantPayout({ id: input.id, account: stripeAccount, amountCents: input.amount_cents, destination: input.destination }),
    findPayout: (row: Row) => findInstantPayout({ id: row.id, account: row.stripe_account_id, since: row.created_at }),
    chargeFee: (row: Row) => chargeInstantFee({ id: row.id, account: row.stripe_account_id, amountCents: row.fee_cents }),
    findFee: (row: Row) => findInstantFee(row.id),
    isDefinitiveFailure: isDefinitiveStripeFailure,
  };
}

async function show(deps: Awaited<ReturnType<typeof setup>>) {
  const { state, top, offer, recent } = await instantView(deps);
  return { on: true, fee_percent: feePercent, state, top, offer, recent };
}

export async function readInstant(userId: string) {
  if (!instantPayoutsOn(process.env)) return { on: false };
  const deps = await setup(userId);
  await settleInstant(deps);
  return show(deps);
}

export async function takeInstant(userId: string, input: Send) {
  if (!instantPayoutsOn(process.env)) throw new PayoutError('SWITCHED_OFF');
  const deps = await setup(userId);
  await settleInstant(deps);
  const outcome = await sendInstant(deps, input);
  return { outcome, ...(await show(deps)) };
}

/** The technician's own Stripe page: bank account, debit card and payouts. Skycar never sees what they enter there. */
export async function technicianStripeLink(userId: string) {
  const { url } = await createTechnicianLoginLink((await setup(userId)).account);
  if (typeof url !== 'string' || !url.startsWith('https://connect.stripe.com/')) throw new PayoutError('UNAVAILABLE');
  return { url };
}

/** The bank sent it back. Works while the setting is off too, because the payout may be older than that. */
export async function markInstantPayoutFailed(input: { id: string; account: string; payoutId: string }) {
  const { error } = await createSupabaseTrustedServerClient().rpc('care_instant_payout_failed', { p_id: input.id, p_stripe_account: input.account, p_payout: input.payoutId });
  if (error) throw new PayoutError('UNAVAILABLE');
}
