import 'server-only';
// Technician payouts (#54, D-013). Technicians connect a Stripe Express account; once the technician has
// completed the job and the customer has confirmed it, Skycar transfers the technician's payout from the
// held customer payment automatically. Failures stay pending for retry and never pay twice.
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import {
  createTechnicianAccount, createAccountOnboardingLink, retrieveAccount, retrievePaymentIntent, createTechnicianTransfer,
  findTechnicianTransfer,
} from '@/server/payments/stripe';
import { accountReadyForPayouts } from '@/server/payments/stripe-core.mjs';
import { reserveOn } from '@/domain/technician/reserve.mjs';
import { releasePayout } from './payout-release.mjs';
import { isDefinitiveStripeFailure } from './refund-flow.mjs';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
export class PayoutError extends Error { constructor(readonly code: string) { super(code); } }
type AccountRow = { stripe_account_id: string; gst_registered: boolean; payouts_enabled: boolean };
export type TechnicianPayoutStatus = { state: 'not_started' } | { state: 'in_progress' | 'ready'; gst_registered: boolean };

const RPC_ERRORS = new Set(['NOT_FOUND', 'INVALID_TRANSITION', 'VALIDATION_FAILED', 'LINK_CONFLICT']);
function fail(error: { message?: string } | null): never {
  throw new PayoutError(error?.message && RPC_ERRORS.has(error.message) ? error.message : 'UNAVAILABLE');
}

export async function expertFor(db: Db, userId: string) {
  const result = await db.rpc('care_payout_expert_for_user', { p_user: userId });
  if (result.error) fail(result.error);
  if (typeof result.data !== 'string') throw new PayoutError('FORBIDDEN');
  return result.data;
}

export async function readAccount(db: Db, expertId: string) {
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
    if (!email) throw new PayoutError('UNAVAILABLE');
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

export type PayoutOutcome = 'transferred' | 'pending' | 'sending' | 'not_confirmed' | 'not_paid' | 'not_technician_completed' | 'no_technician_price' | 'payouts_not_ready';

// Pays the technician once both sides have confirmed. Safe to call repeatedly: the database creates one
// payout per journey, re-checks eligibility before a retry, and looks for an earlier transfer before sending again.
export async function releaseCarePayout(db: Db, journeyId: string): Promise<PayoutOutcome> {
  try {
    const outcome = await releasePayout({
      prepare: async (id: string) => {
        const prepared = await db.rpc('care_payout_prepare', { p_journey: id });
        if (prepared.error) fail(prepared.error);
        return ((prepared.data as unknown[] | null) ?? [])[0];
      },
      funding: async (payoutId: string) => {
        const read = await db.rpc('care_payout_funding', { p_payout: payoutId });
        if (read.error) fail(read.error);
        return ((read.data as unknown[] | null) ?? [])[0];
      },
      claim: async (payoutId: string) => {
        const claimed = await db.rpc('care_payout_claim', { p_payout: payoutId });
        if (claimed.error) fail(claimed.error);
        return ((claimed.data as unknown[] | null) ?? [])[0];
      },
      keepBack: async (payoutId: string, reconcile: boolean) => {
        const kept = await db.rpc('care_reserve_hold', { p_payout: payoutId, p_extra: null, p_on: reserveOn(process.env), p_reconcile: reconcile });
        if (kept.error) fail(kept.error);
        return kept.data as number;
      },
      findTransfer: findTechnicianTransfer,
      retrievePaymentIntent,
      createTransfer: createTechnicianTransfer,
      recordAttempt: async (payoutId: string, token: string, transferId: string | null, outcome: string) => {
        const recorded = await db.rpc('care_payout_record_attempt', { p_payout: payoutId, p_token: token, p_transfer: transferId, p_outcome: outcome });
        if (recorded.error) fail(recorded.error);
        return recorded.data as string;
      },
      isDefinitiveFailure: isDefinitiveStripeFailure,
    }, journeyId) as PayoutOutcome;
    if (outcome === 'pending' || outcome === 'sending') console.error(JSON.stringify({ event: 'care_payout_pending', journey_id: journeyId }));
    return outcome;
  } catch (error) {
    if (error instanceof PayoutError) throw error;
    throw new PayoutError('UNAVAILABLE');
  }
}

export async function payoutSummary(db: Db, journeyId: string) {
  const result = await db.rpc('care_payout_summary', { p_journey: journeyId });
  if (result.error) return { status: 'unavailable' as const };
  const row = (result.data as { status: string; amount_cents: number; gst_cents: number; attempts: number; transferred_at: string | null }[] | null)?.[0];
  return row ? { status: row.status as 'pending' | 'sending' | 'transferred', amount_cents: row.amount_cents, gst_cents: row.gst_cents, attempts: row.attempts, transferred_at: row.transferred_at } : { status: 'none' as const };
}

export async function markAccountFromStripe(account: unknown) {
  const ready = accountReadyForPayouts(account);
  const id = (account as { id?: unknown } | null)?.id;
  if (typeof id !== 'string') return;
  const result = await createSupabaseTrustedServerClient().rpc('care_payout_account_set_enabled', { p_stripe_account: id, p_enabled: ready });
  if (result.error) throw new PayoutError('UNAVAILABLE');
}
