// The one email that asks a customer for a Google review, a day after their job ended (docs/GOOGLE_REVIEWS.md).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { goodTimeToAsk } from '../../domain/care/google-review.mjs';
import { emailHtml } from '../notifications/templates.mjs';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function stopKey(secret, id) { return createHmac('sha256', secret).update(`skycar:google-review-stop:v1:${id}`).digest('hex'); }
export function verifyStopKey(secret, id, key) {
  return typeof id === 'string' && ID.test(id) && typeof key === 'string' && /^[0-9a-f]{64}$/.test(key)
    && timingSafeEqual(Buffer.from(key, 'hex'), Buffer.from(stopKey(secret, id), 'hex'));
}

/** @param {{ journeyId: string, reviewUrl: string, baseUrl: string, secret: string }} options */
export function renderGoogleReviewEmail({ journeyId, reviewUrl, baseUrl, secret }) {
  const base = new URL(baseUrl);
  if (!ID.test(journeyId) || (base.protocol !== 'https:' && base.hostname !== 'localhost')) throw new Error('INVALID_REVIEW_EMAIL');
  const stop = new URL(`/care/reviews/stop?booking=${journeyId}&key=${stopKey(secret, journeyId)}`, base).href;
  const heading = 'How was Skycar?';
  const body = ['Thank you for booking with Skycar. Would you tell others how it went?', 'An honest Google review takes about a minute and helps people decide. You’ll need a Google account.',
    'If something about the work isn’t right, reply to this email and we’ll help.'];
  const why = 'You’re receiving this because you booked a service with Skycar. We only email about this once.';
  return {
    subject: 'Would you review Skycar on Google?',
    text: [heading, ...body, `Review Skycar on Google: ${reviewUrl}`, why, `Don’t email me about reviews: ${stop}`].join('\n\n'),
    html: emailHtml({ heading, body, link: reviewUrl, site: base.href, action: 'Review Skycar on Google',
      footer: `${why} <a href="${stop.replaceAll('&', '&amp;')}" style="color:#6b7280">Don’t email me about reviews</a>` }),
  };
}

/** @param {{ db: any, send: (message: any) => Promise<{ outcome: string }>, reviewUrl: string, baseUrl: string, secret: string, limit?: number, now?: Date }} options */
export async function sendGoogleReviewEmails({ db, send, reviewUrl, baseUrl, secret, limit = 25, now = new Date() }) {
  const summary = { claimed: 0, sent: 0 };
  if (!goodTimeToAsk(now)) return summary;
  const due = await db.rpc('care_google_review_claim', { p_limit: limit });
  if (due.error) throw new Error('GOOGLE_REVIEW_CLAIM_FAILED');
  summary.claimed = due.data.length;
  for (const row of due.data) {
    let outcome = 'failed';
    try {
      const message = renderGoogleReviewEmail({ journeyId: row.journey_id, reviewUrl, baseUrl, secret });
      ({ outcome } = await send({ to: row.email, ...message, idempotencyKey: `skycar-google-review-${row.journey_id}` }));
    } catch { /* recorded as failed */ }
    if (outcome === 'sent') summary.sent += 1;
    else console.warn(JSON.stringify({ event: 'google_review_email_not_sent', journey_id: row.journey_id, outcome }));
    const finished = await db.rpc('care_google_review_finish', { p_journey: row.journey_id, p_outcome: outcome });
    // Claimed again after 10 minutes. The same key stops the email provider from sending a second copy.
    if (finished.error) console.warn(JSON.stringify({ event: 'google_review_finish_failed', journey_id: row.journey_id }));
  }
  return summary;
}
