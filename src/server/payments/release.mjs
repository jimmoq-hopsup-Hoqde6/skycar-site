import { careTechnicianPayout } from '../../domain/care/pricing.mjs';

export class ReleaseError extends Error {}
export function releaseAmount(s) {
  return Number.isSafeInteger(s?.base) && typeof s.gst === 'boolean'
    ? careTechnicianPayout(s.base, { gstRegistered: s.gst }).total_cents
    : null;
}
export function releaseSummary(s) {
  if (!s) return null;
  return {
    payment_id: s.payment_id,
    expert_id: s.expert_id,
    expert_name: s.expert_name,
    destination: s.destination,
    amount: releaseAmount(s),
    blocked: s.blocked,
    issues: s.issues,
    transfer: s.released,
    pending: Boolean(s.requested_at && !s.released),
    test_mode: s.test_mode,
  };
}
export async function verifyRecipient(stripe, destination, expert) {
  if (!/^acct_[A-Za-z0-9]{1,100}$/.test(destination)) throw new ReleaseError('PAYOUT_SETUP');
  const account = await stripe('GET', 'accounts/' + destination);
  if (
    account.id !== destination ||
    account.metadata?.skycar_expert_id !== expert ||
    account.payouts_enabled !== true ||
    account.capabilities?.transfers !== 'active'
  )
    throw new ReleaseError('PAYOUT_SETUP');
}
function matchesTransfer(t, s, amount, group) {
  return (
    t?.object === 'transfer' &&
    /^tr_[A-Za-z0-9]+$/.test(t.id) &&
    t.livemode === false &&
    t.amount === amount &&
    t.currency === 'aud' &&
    t.destination === s.destination &&
    t.source_transaction === s.source_charge &&
    t.transfer_group === group &&
    t.metadata?.skycar_payment_id === s.payment_id &&
    t.reversed === false &&
    t.amount_reversed === 0
  );
}
// An uncertain request always reconciles against Stripe, even after Stripe's key expires.
// Once the safe retry window passes, only read-back is permitted.
export async function releaseToTechnician({ s, confirmation, stripe, prepare, finish, now = Date.now }) {
  const amount = releaseAmount(s);
  if (
    !s ||
    s.test_mode !== true ||
    !amount ||
    confirmation?.payment_id !== s.payment_id ||
    confirmation.destination !== s.destination ||
    confirmation.amount !== amount ||
    confirmation.confirmed !== true
  )
    throw new ReleaseError('RELEASE_BLOCKED');
  if (s.released) return s.released;
  if (s.blocked && !s.requested_at) throw new ReleaseError('RELEASE_BLOCKED');
  const group = 'care_release_' + s.payment_id;
  const reconcile = async (snapshot) => {
    const list = await stripe('GET', 'transfers', { transfer_group: group, limit: 2 });
    if (
      list.object !== 'list' ||
      !Array.isArray(list.data) ||
      list.has_more !== false ||
      list.data.length > 1
    )
      throw new ReleaseError('RELEASE_RECONCILE');
    const [transfer] = list.data;
    if (!transfer) return null;
    if (!matchesTransfer(transfer, snapshot, amount, group)) throw new ReleaseError('RELEASE_RECONCILE');
    await finish(transfer.id);
    return transfer.id;
  };
  if (s.requested_at) {
    const found = await reconcile(s);
    if (found) return found;
    if (s.blocked) throw new ReleaseError('RELEASE_BLOCKED');
  }
  await verifyRecipient(stripe, s.destination, s.expert_id);
  const intent = await stripe('GET', 'payment_intents/' + s.intent, { 'expand[]': 'latest_charge' });
  const ch = intent.latest_charge;
  if (
    intent.id !== s.intent ||
    intent.status !== 'succeeded' ||
    intent.livemode !== false ||
    intent.currency !== 'aud' ||
    intent.amount_received !== s.gross ||
    intent.metadata?.skycar_payment_id !== s.payment_id ||
    !ch ||
    !/^ch_[A-Za-z0-9]+$/.test(ch.id) ||
    ch.payment_intent !== s.intent ||
    ch.livemode !== false ||
    ch.status !== 'succeeded' ||
    ch.currency !== 'aud' ||
    ch.amount_captured !== s.gross ||
    ch.amount_refunded !== 0 ||
    ch.refunded !== false ||
    ch.disputed !== false
  )
    throw new ReleaseError('RELEASE_BLOCKED');
  const reserved = await prepare(ch.id, amount);
  if (reserved.released) return reserved.released;
  if (reserved.blocked || reserved.source_charge !== ch.id || reserved.reserved_cents !== amount)
    throw new ReleaseError('RELEASE_BLOCKED');
  const age = now() - Date.parse(reserved.requested_at);
  if (!Number.isFinite(age) || age >= 22 * 3600_000) throw new ReleaseError('RELEASE_RECONCILE');
  const transfer = await stripe(
    'POST',
    'transfers',
    {
      amount,
      currency: 'aud',
      destination: s.destination,
      source_transaction: ch.id,
      transfer_group: group,
      metadata: { skycar_payment_id: s.payment_id },
    },
    group,
  );
  if (!matchesTransfer(transfer, reserved, amount, group)) throw new ReleaseError('RELEASE_RECONCILE');
  await finish(transfer.id);
  return transfer.id;
}
