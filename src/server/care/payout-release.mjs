// Technician payout release (#54, D-013, reviews of #196/#197), with storage and Stripe injected so the
// order of operations is unit tested. Nothing reaches Stripe unless the database says the payout is
// eligible AND this worker holds the current claim ('sending', under the journey lock that refunds also
// take), so a transfer and a refund can never both go through.
//
// A payout returns to 'pending' (which lets a refund proceed) only when this worker is certain no transfer
// exists: on a fresh claim nothing was ever sent, and on a reconcile claim (the payout was already
// 'sending') Stripe was asked first and lists no transfer for it. Any uncertainty keeps it 'sending'.
//   deps.prepare(journeyId)            -> row from care_payout_prepare (blocked reason or payout)
//   deps.funding(payoutId)             -> {card_cents, refusals}: what the card paid, and sends that made no transfer
//   deps.claim(payoutId)               -> {outcome: 'claimed'|'transferred'|'blocked'|'busy', claim_token, reconcile, may_send}
//   deps.keepBack(payoutId, reconcile) -> cents kept for the technician's warranty reserve (D-025); always the same answer
//   deps.findTransfer({payoutId, journeyId}) -> the Stripe Transfer already made for this payout, or null
//   deps.retrievePaymentIntent(id)     -> Stripe PaymentIntent
//   deps.createTransfer(input)         -> Stripe Transfer (the same idempotency key until a send certainly made none)
//   deps.recordAttempt(payoutId, token, transferId, outcome) -> 'transferred' | 'pending' | 'sending'
//   deps.isDefinitiveFailure(error)    -> true when Stripe definitely refused the request
const TRANSFER_ID = /^tr_[A-Za-z0-9]{1,250}$/;

export async function releasePayout(deps, journeyId) {
  const row = await deps.prepare(journeyId);
  if (!row || typeof row !== 'object') throw new Error('UNAVAILABLE');
  if (row.blocked) return row.blocked;
  if (row.status === 'transferred') return 'transferred';
  if ((row.status !== 'pending' && row.status !== 'sending') || !row.payout_id || !row.stripe_account_id || !Number.isSafeInteger(row.amount_cents)) {
    throw new Error('UNAVAILABLE');
  }
  const funding = await deps.funding(row.payout_id);
  if (!Number.isSafeInteger(funding?.card_cents) || !Number.isSafeInteger(funding.refusals)) throw new Error('UNAVAILABLE');
  // Drawn on the customer's charge when that covers it. A gift voucher can leave the charge smaller than the
  // payout, and then it comes from Skycar's Stripe balance.
  const fromCharge = funding.card_cents >= row.amount_cents;
  if (fromCharge && !row.stripe_payment_intent_id) throw new Error('UNAVAILABLE');
  const claim = await deps.claim(row.payout_id);
  if (claim?.outcome === 'transferred') return 'transferred';
  if (claim?.outcome === 'busy') return 'sending';
  if (claim?.outcome !== 'claimed' || !claim.claim_token) return 'not_paid';
  const record = (transferId, outcome) => deps.recordAttempt(row.payout_id, claim.claim_token, transferId, outcome);

  if (claim.reconcile) {
    // An earlier dispatch may have reached Stripe. Until Stripe says otherwise, nothing is released.
    let existing;
    try { existing = await deps.findTransfer({ payoutId: row.payout_id, journeyId }); }
    catch { return record(null, 'unknown'); }
    if (existing) return TRANSFER_ID.test(existing.id ?? '') ? record(existing.id, 'transferred') : record(null, 'unknown');
  }
  // From here no transfer exists for this payout.
  if (!claim.may_send) return record(null, 'not_sent');
  let kept;
  try { kept = await deps.keepBack(row.payout_id, claim.reconcile === true); }
  catch { return record(null, 'not_sent'); }
  if (!Number.isSafeInteger(kept) || kept < 0 || kept >= row.amount_cents) return record(null, 'not_sent');
  let charge;
  if (fromCharge) {
    let intent;
    try { intent = await deps.retrievePaymentIntent(row.stripe_payment_intent_id); }
    catch { return record(null, 'not_sent'); }
    charge = typeof intent?.latest_charge === 'string' ? intent.latest_charge : intent?.latest_charge?.id;
    if (intent?.status !== 'succeeded' || !charge) return record(null, 'not_sent');
  }
  let transfer;
  try {
    transfer = await deps.createTransfer({
      payoutId: row.payout_id, journeyId, amountCents: row.amount_cents - kept, destination: row.stripe_account_id, sourceCharge: charge, refusals: funding.refusals,
    });
  } catch (error) {
    return record(null, deps.isDefinitiveFailure(error) ? 'not_sent' : 'unknown');
  }
  return TRANSFER_ID.test(transfer?.id ?? '') ? record(transfer.id, 'transferred') : record(null, 'unknown');
}
