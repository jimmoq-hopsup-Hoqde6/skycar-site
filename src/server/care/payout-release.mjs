// Technician payout release (#54, D-013), with its storage and Stripe calls injected so the order of
// operations is unit tested: nothing reaches Stripe unless the database says the payout is eligible.
//   deps.prepare(journeyId)            -> row from care_payout_prepare (blocked reason or payout)
//   deps.retrievePaymentIntent(id)     -> Stripe PaymentIntent
//   deps.createTransfer(input)         -> Stripe Transfer
//   deps.recordAttempt(payoutId, trId) -> 'transferred' | 'pending'
export async function releasePayout(deps, journeyId) {
  const row = await deps.prepare(journeyId);
  if (!row || typeof row !== 'object') throw new Error('UNAVAILABLE');
  if (row.blocked) return row.blocked;
  if (row.status === 'transferred') return 'transferred';
  if (row.status !== 'pending' || !row.payout_id || !row.stripe_payment_intent_id || !row.stripe_account_id || !Number.isSafeInteger(row.amount_cents)) {
    throw new Error('UNAVAILABLE');
  }
  let transferId = null;
  try {
    const intent = await deps.retrievePaymentIntent(row.stripe_payment_intent_id);
    const charge = typeof intent?.latest_charge === 'string' ? intent.latest_charge : intent?.latest_charge?.id;
    if (intent?.status === 'succeeded' && charge) {
      const transfer = await deps.createTransfer({
        payoutId: row.payout_id, journeyId, amountCents: row.amount_cents, destination: row.stripe_account_id, sourceCharge: charge,
      });
      if (/^tr_[A-Za-z0-9]{1,250}$/.test(transfer?.id ?? '')) transferId = transfer.id;
    }
  } catch { transferId = null; }
  return (await deps.recordAttempt(row.payout_id, transferId)) === 'transferred' ? 'transferred' : 'pending';
}
