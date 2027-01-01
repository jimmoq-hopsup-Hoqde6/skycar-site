import 'server-only';
import { customerRewardOn, readJobPoints } from '@/domain/goals/pack.mjs';
import type { JourneyAccess } from '@/server/care/journey/repository';

/** What the booking page says about the points of this job (docs/GOALS.md). Null while the reward bar is off, and for staff.
 * An extra: without an answer the page says nothing. */
export async function bookingPoints(access: JourneyAccess, finished: boolean) {
  if (!customerRewardOn(process.env) || access.admin) return null;
  // A guest booking has an owner once it is in somebody's Garage.
  const owner = access.kind === 'account' ? access.actor : access.owner;
  const [reward, extras] = await Promise.all([
    owner ? access.db.rpc('customer_reward', { p_actor: owner }) : null,
    finished ? access.db.from('care_extra_work').select('total_price_cents,partial_refunded_cents').eq('journey_id', access.id).eq('status', 'approved').eq('payment_status', 'held') : null,
  ]);
  if (reward?.error || extras?.error) return null;
  const extra_cents = (extras?.data ?? []).reduce((sum, item) => sum + item.total_price_cents - (item.partial_refunded_cents ?? 0), 0);
  const bar = reward?.data;
  return readJobPoints({ extra_cents, bar: !bar || bar.needs_garage ? 'closed' : !bar.earned ? 'open' : bar.address || bar.sent_at ? 'done' : 'unlocked' });
}
