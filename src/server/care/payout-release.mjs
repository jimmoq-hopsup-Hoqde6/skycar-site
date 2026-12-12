// Technician payout release (#54, D-013, reviews of #196/#197), with storage and Stripe injected so the
// order of operations is unit tested. Nothing reaches Stripe unless the database says the payout is
// eligible AND it has been claimed ('sending') under the journey lock that refunds also take, so a
// transfer and a refund can never both go through.
//   deps.prepare(journeyId)              -> row from care_payout_prepare (blocked reason or payout)
//   deps.claim(payoutId)                 -> 'claimed' | 'transferred' | 'blocked'
//   deps.retrievePaymentIntent(id)       -> Stripe PaymentIntent
//   deps.createTransfer(input)           -> Stripe Transfer (fixed idempotency key per payout)
//   deps.recordAttempt(payoutId, transferId, definitiveFailure) -> 'transferred' | 'pending' | 'sending'
//   deps.isDefinitiveFailure(error)      -> true when Stripe definitely refused the request
export async function releasePayout(deps, journeyId) {
  const row = await deps.prepare(journeyId);
  if (!row || typeof row !== 'object') throw new Error('UNAVAILABLE');
  if (row.blocked) return row.blocked;
  if (row.status === 'transferred') return 'transferred';
  if ((row.status !== 'pending' && row.status !== 'sending') || !row.payout_id || !row.stripe_payment_intent_id || !row.stripe_account_id || !Number.isSafeInteger(row.amount_cents)) {
    throw new Error('UNAVAILABLE');
  }
  const claim = await deps.claim(row.payout_id);
  if (claim === 'transferred') return 'transferred';
  if (claim !== 'claimed') return 'not_paid';
  let intent;
  try { intent = await deps.retrievePaymentIntent(row.stripe_payment_intent_id); }
  catch (error) { return deps.recordAttempt(row.payout_id, null, deps.isDefinitiveFailure(error)); }
  const charge = typeof intent?.latest_charge === 'string' ? intent.latest_charge : intent?.latest_charge?.id;
  // No transfer was attempted, so returning to pending is safe.
  if (intent?.status !== 'succeeded' || !charge) return deps.recordAttempt(row.payout_id, null, true);
  let transfer;
  try {
    transfer = await deps.createTransfer({
      payoutId: row.payout_id, journeyId, amountCents: row.amount_cents, destination: row.stripe_account_id, sourceCharge: charge,
    });
  } catch (error) {
    // Unknown outcomes stay 'sending' (blocking refunds) until a retry with the same key resolves them.
    return deps.recordAttempt(row.payout_id, null, deps.isDefinitiveFailure(error));
  }
  const transferId = /^tr_[A-Za-z0-9]{1,250}$/.test(transfer?.id ?? '') ? transfer.id : null;
  return deps.recordAttempt(row.payout_id, transferId, false);
}
