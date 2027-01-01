// "Rewards coming soon": keeps the email of someone who asked to hear when rewards start (docs/REWARDS_TEASER.md).
import { createHmac } from 'node:crypto';
import { EARLY_ACCESS_WORDING } from '../../domain/rewards/teaser.mjs';
import { fault, normalizedEmail, readJson, strictObject } from '../auth/http.mjs';
import { API_ROUTE_TEMPLATES, apiResult, withApiBoundary } from '../http/api-boundary.mjs';
import { visitorOf } from '../quoting/photo-check-limit.ts';

/** Limits for any 24 hours. Phones on one mobile network can share an address, so a visitor gets a few. */
export const EARLY_ACCESS_LIMITS = { perVisitor: 10, total: 500 };
const INVALID = 'Enter a valid email address.';

/** Off unless REWARDS_TEASER=on. */
export const rewardsTeaserOn = env => env.REWARDS_TEASER === 'on';

export function createEarlyAccessHandler({ on, db, secret }, options = {}) {
  return request => withApiBoundary(request, API_ROUTE_TEMPLATES.earlyAccess, async () => {
    const input = strictObject(await readJson(request, INVALID), ['email'], INVALID);
    const email = normalizedEmail(input.email);
    if (!email) fault('VALIDATION_FAILED', 400, INVALID);
    if (!on()) fault('NOT_FOUND', 404, 'This list isn’t open at the moment.');
    // Vercel owns this header, so a visitor can't choose it.
    const address = request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim() || 'unknown';
    let answer;
    try {
      const visitor = createHmac('sha256', secret()).update(`early-access:${visitorOf(address)}`).digest('hex');
      const { data, error } = await db().rpc('early_access_join', { p_email: email, p_wording: EARLY_ACCESS_WORDING, p_visitor: visitor,
        p_per_visitor: EARLY_ACCESS_LIMITS.perVisitor, p_total: EARLY_ACCESS_LIMITS.total });
      if (!error) answer = data;
    } catch { /* Answered below, without details. */ }
    if (answer === 'visitor_reached' || answer === 'total_reached') fault('RATE_LIMITED', 429, 'We can’t add more emails right now. Please try again tomorrow.');
    if (answer !== 'ok') fault('UNAVAILABLE', 503, 'We couldn’t save your email just now. Please try again.', { retryable: true });
    // The same answer for a new email and one that was already on the list.
    return apiResult({ joined: true });
  }, options);
}
