// Instant payouts (D-054), with storage and Stripe injected so the order of operations is unit tested.
//
// A payout is only marked 'not_sent' (which gives a free one back) when Stripe certainly has none: it refused, or it was
// asked later and lists none. The fee is taken after the payout exists, so a payout that never went out costs nothing.
import { INSTANT_FEE_BPS, INSTANT_MAX_CENTS, INSTANT_MIN_CENTS } from '../../domain/technician/instant-payout.mjs';

const PAYOUT_ID = /^po_[A-Za-z0-9]{1,250}$/, PAYMENT_ID = /^(py|ch)_[A-Za-z0-9]{1,250}$/;
// A request can still be on its way for a while after Skycar stopped waiting for it.
const SETTLE_MS = 10 * 60 * 1000;

/** The technician's card or bank account that can take an instant payout. Their usual one comes first. */
export function instantDestination(accounts) {
  const able = (Array.isArray(accounts) ? accounts : []).filter(item => item?.currency === 'aud' && typeof item.id === 'string'
    && ['card', 'bank_account'].includes(item.object) && /^\d{2,4}$/.test(item.last4 ?? '') && item.available_payout_methods?.includes('instant'));
  return able.find(item => item.default_for_currency) ?? able[0] ?? null;
}

/** Cents that can leave now, or null when Stripe doesn't offer this account instant payouts. */
export function instantBalance(balance) {
  if (!Array.isArray(balance?.instant_available)) return null;
  const aud = balance.instant_available.find(item => item?.currency === 'aud');
  return aud && Number.isSafeInteger(aud.amount) ? Math.min(Math.max(aud.amount, 0), INSTANT_MAX_CENTS) : 0;
}

/** Settles earlier payouts Stripe didn't confirm and collects fees still due. Problems wait for the next visit. */
export async function settleInstant(deps) {
  for (const row of await deps.open()) {
    let status = row.status;
    if (status === 'sending') {
      let found;
      try { found = await deps.findPayout(row); } catch { continue; }
      if (found) status = PAYOUT_ID.test(found.id ?? '') ? await deps.record(row.id, found.id) : status;
      else if (deps.now() - Date.parse(row.created_at) > SETTLE_MS) status = await deps.record(row.id, null);
    }
    if (status === 'sent' && row.fee_cents > 0) await collectFee(deps, row, true);
  }
}

// `again`: an earlier try may have gone through, and Stripe forgets repeated requests after a day, so look first.
async function collectFee(deps, row, again) {
  try {
    const payment = (again && await deps.findFee(row)) || await deps.chargeFee(row);
    if (PAYMENT_ID.test(payment?.id ?? '') && payment.status === 'succeeded') await deps.feeCollected(row.id, payment.id);
  } catch { deps.log('instant_payout_fee_due', row.id); }
}

/** What the technician can do now. */
export async function instantView(deps) {
  const recent = await deps.recent();
  if (recent.some(item => item.status === 'sending')) return { state: 'sending', offer: null, recent, top: (await deps.terms(0)).top };
  const [balance, accounts] = await Promise.all([deps.balance(), deps.destinations()]);
  const gross = instantBalance(balance), to = instantDestination(accounts);
  const terms = await deps.terms(gross ?? 0);
  const state = !to ? 'no_destination' : gross === null ? 'not_available' : gross - terms.fee_cents < INSTANT_MIN_CENTS ? 'empty' : 'ready';
  return {
    state, recent, top: terms.top, destination: to?.id,
    offer: state === 'ready' ? { gross_cents: gross, fee_cents: terms.fee_cents, kind: terms.kind, to: { type: to.object, last4: to.last4 } } : null,
  };
}

/** Sends what the technician agreed to: { id, gross_cents, fee_cents }. Returns 'sent', 'sending', 'not_sent' or 'changed'. */
export async function sendInstant(deps, input) {
  const view = await instantView(deps);
  // The same tap again: the balance has changed because the first one worked.
  const handled = view.recent.find(item => item.id === input.id);
  if (handled) return answer(handled.status);
  if (view.state === 'sending') return 'sending';
  if (!view.offer || view.offer.gross_cents !== input.gross_cents || view.offer.fee_cents !== input.fee_cents) return 'changed';
  const started = await deps.start(input);
  if (started !== 'new') return started === 'busy' ? 'sending' : answer(started);
  const row = { id: input.id, stripe_account_id: deps.account, gross_cents: input.gross_cents, fee_cents: input.fee_cents };
  let payout;
  try {
    payout = await deps.createPayout({ ...row, amount_cents: row.gross_cents - row.fee_cents, destination: view.destination });
  } catch (error) {
    if (!deps.isDefinitiveFailure(error)) return 'sending';
    await deps.record(row.id, null);
    return 'not_sent';
  }
  if (!PAYOUT_ID.test(payout?.id ?? '')) return 'sending';
  const status = await deps.record(row.id, payout.id);
  if (status === 'sent' && row.fee_cents > 0) await collectFee(deps, row, false);
  return answer(status);
}
// A payout the bank sent back didn't reach the technician.
const answer = status => status === 'failed' ? 'not_sent' : status;

export const feePercent = INSTANT_FEE_BPS / 100;
