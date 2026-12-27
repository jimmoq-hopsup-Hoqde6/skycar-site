// Sends the refunds for jobs both sides agreed to cancel (D-028). Kept apart from Stripe and the database so it can be tested.
/** @typedef {{ offer_id: string, journey_id: string, booking_status: string, unsent: boolean }} AgreedJob */

/**
 * `due` lists agreed jobs whose refund isn't finished. Each refund is safe to repeat, so whatever fails is tried again on the
 * next run. `alert` is told about every job with money that hasn't been sent.
 * @template {AgreedJob} T
 * @param {{ due: (limit: number, journeyId: string | null) => Promise<T[]>, refundBooking: (job: T) => Promise<unknown>, refundExtras: (job: T) => Promise<unknown>, alert: (job: T) => void }} deps
 * @param {number} limit
 * @param {string | null} journeyId
 */
export async function runAgreedRefunds({ due, refundBooking, refundExtras, alert }, limit, journeyId = null) {
  const jobs = await due(limit, journeyId);
  let waiting = 0;
  for (const job of jobs) {
    // One refund failing never holds up the other.
    if (job.booking_status !== 'refunded') await refundBooking(job).catch(() => failed(job));
    await refundExtras(job).catch(() => failed(job));
    const [left] = await due(1, job.journey_id).catch(() => [job]);
    if (!left?.unsent) continue;
    waiting++;
    alert(job);
  }
  return { tried: jobs.length, waiting };
}

/** @param {AgreedJob} job */
function failed(job) {
  console.error(JSON.stringify({ event: 'agreed_refund_failed', journey_id: job.journey_id }));
}
