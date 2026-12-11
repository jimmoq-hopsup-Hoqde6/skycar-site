import 'server-only';
// Technician payouts (#54, D-013). Technicians connect a Stripe Express account; once the technician has
// completed the job and the customer has confirmed it, Skycar transfers the technician's payout from the
// held customer payment automatically. Failures stay pending for retry and never pay twice.
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import {
  createTechnicianAccount, createAccountOnboardingLink, retrieveAccount, retrievePaymentIntent, createTechnicianTransfer,
} from '@/server/payments/stripe';
import { accountReadyForPayouts } from '@/server/payments/stripe-core.mjs';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
export class PayoutError extends Error { constructor(readonly code: string) { super(code); } }
type AccountRow = { stripe_account_id: string; gst_registered: boolean; payouts_enabled: boolean };
export type TechnicianPayoutStatus = { state: 'not_started' } | { state: 'in_progress' | 'ready'; gst_registered: boolean };

const RPC_ERRORS = new Set(['NOT_FOUND', 'INVALID_TRANSITION', 'VALIDATION_FAILED', 'LINK_CONFLICT']);
function fail(error: { message?: string } | null): never {
  throw new PayoutError(error?.message && RPC_ERRORS.has(error.message) ? error.message : 'UNAVAILABLE');
}

async function expertFor(db: Db, userId: string) {
  const result = await db.rpc('care_payout_expert_for_user', { p_user: userId });
  if (result.error) fail(result.error);
  if (typeof result.data !== 'string') throw new PayoutError('FORBIDDEN');
  return result.data;
}

async function readAccount(db: Db, expertId: string) {
  const result = await db.rpc('care_payout_account_read', { p_expert: expertId });
  if (result.error) fail(result.error);
  return ((result.data as AccountRow[] | null) ?? [])[0] ?? null;
}

// Re-checks Stripe while setup is unfinished, so a technician returning from Stripe sees "ready" at once.
export async function technicianPayoutStatus(userId: string): Promise<TechnicianPayoutStatus> {
  const db = createSupabaseTrustedServerClient();
  const account = await readAccount(db, await expertFor(db, userId));
  if (!account) return { state: 'not_started' };
  let ready = account.payouts_enabled;
  if (!ready) {
    try { ready = accountReadyForPayouts(await retrieveAccount(account.stripe_account_id)); } catch { ready = false; }
    if (ready) {
      const saved = await db.rpc('care_payout_account_set_enabled', { p_stripe_account: account.stripe_account_id, p_enabled: true });
      if (saved.error) fail(saved.error);
    }
  }
  return { state: ready ? 'ready' : 'in_progress', gst_registered: account.gst_registered };
}

// Creates (once) the technician's Stripe account, saves their GST status and returns Stripe's
// onboarding link, where they enter their ID and bank details directly with Stripe.
export async function startTechnicianPayoutSetup(userId: string, email: string | undefined, gstRegistered: boolean, appOrigin: string) {
  const db = createSupabaseTrustedServerClient();
  const expertId = await expertFor(db, userId);
  const existing = await readAccount(db, expertId);
  let accountId = existing?.stripe_account_id;
  if (!accountId) {
    try { accountId = (await createTechnicianAccount({ expertId, email })).id; } catch { throw new PayoutError('UNAVAILABLE'); }
  }
  const saved = await db.rpc('care_payout_account_save', { p_expert: expertId, p_stripe_account: accountId, p_gst_registered: gstRegistered });
  if (saved.error) fail(saved.error);
  try {
    const link = await createAccountOnboardingLink({
      account: accountId, returnUrl: `${appOrigin}/technician/payouts?setup=return`, refreshUrl: `${appOrigin}/technician/payouts?setup=refresh`,
    });
    if (typeof link.url !== 'string' || !link.url.startsWith('https://')) throw new Error('bad link');
    return { url: link.url };
  } catch { throw new PayoutError('UNAVAILABLE'); }
}

type Prepared = { blocked: string | null; payout_id: string | null; status: 'pending' | 'transferred' | null; amount_cents: number | null;
  stripe_account_id: string | null; stripe_payment_intent_id: string | null; stripe_transfer_id: string | null };
export type PayoutOutcome = 'transferred' | 'pending' | 'not_confirmed' | 'not_paid' | 'no_technician_price' | 'payouts_not_ready';

// Pays the technician once both sides have confirmed. Safe to call repeatedly: the database creates one
// payout per journey and Stripe's idempotency key is fixed per payout.
export async function releaseCarePayout(db: Db, journeyId: string): Promise<PayoutOutcome> {
  const prepared = await db.rpc('care_payout_prepare', { p_journey: journeyId });
  if (prepared.error) fail(prepared.error);
  const row = ((prepared.data as Prepared[] | null) ?? [])[0];
  if (!row) throw new PayoutError('UNAVAILABLE');
  if (row.blocked) return row.blocked as PayoutOutcome;
  if (row.status === 'transferred') return 'transferred';
  const payoutId = row.payout_id!;
  let transferId: string | null = null;
  try {
    const intent = await retrievePaymentIntent(row.stripe_payment_intent_id!);
    const charge = typeof intent.latest_charge === 'string' ? intent.latest_charge : intent.latest_charge?.id;
    if (intent.status !== 'succeeded' || !charge) throw new Error('payment not settled');
    transferId = (await createTechnicianTransfer({
      payoutId, journeyId, amountCents: row.amount_cents!, destination: row.stripe_account_id!, sourceCharge: charge,
    })).id;
    if (!/^tr_[A-Za-z0-9]{1,250}$/.test(transferId)) transferId = null;
  } catch { transferId = null; }
  const recorded = await db.rpc('care_payout_record_attempt', { p_payout: payoutId, p_transfer: transferId });
  if (recorded.error) fail(recorded.error);
  if (recorded.data !== 'transferred') {
    console.error(JSON.stringify({ event: 'care_payout_pending', journey_id: journeyId, payout_id: payoutId }));
    return 'pending';
  }
  return 'transferred';
}

export async function payoutSummary(db: Db, journeyId: string) {
  const result = await db.rpc('care_payout_summary', { p_journey: journeyId });
  if (result.error) return { status: 'unavailable' as const };
  const row = (result.data as { status: string; amount_cents: number; gst_cents: number; attempts: number; transferred_at: string | null }[] | null)?.[0];
  return row ? { status: row.status as 'pending' | 'transferred', amount_cents: row.amount_cents, gst_cents: row.gst_cents, attempts: row.attempts, transferred_at: row.transferred_at } : { status: 'none' as const };
}

export async function markAccountFromStripe(account: unknown) {
  const ready = accountReadyForPayouts(account);
  const id = (account as { id?: unknown } | null)?.id;
  if (typeof id !== 'string') return;
  const result = await createSupabaseTrustedServerClient().rpc('care_payout_account_set_enabled', { p_stripe_account: id, p_enabled: ready });
  if (result.error) throw new PayoutError('UNAVAILABLE');
}
