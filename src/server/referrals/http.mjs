import { readReferrals } from '../../domain/care/credit.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const errors = {
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'Use a customer account to invite friends.'],
  REFERRALS_OFF: [404, 'Referral rewards aren’t available right now.'],
};
export function referralFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code])
    : new ApiFault('REFERRALS_UNAVAILABLE', 503, 'Your rewards could not be loaded. Please try again.');
}

/** `load(create)` returns the signed-in customer's own code and rewards, making a code first when asked. */
export function createReferralHandlers({ enabled, load }, options = {}) {
  const run = (request, create) => withApiBoundary(request, API_ROUTE_TEMPLATES.careReferrals, async () => {
    if (!enabled()) throw referralFault('REFERRALS_OFF');
    if (create) strictObject(await readJson(request, 'Try again.'), [], 'Try again.');
    const data = await load(create);
    try { return apiResult(readReferrals(data)); } catch { throw referralFault('REFERRALS_UNAVAILABLE'); }
  }, options).then(response => { response.headers.set('Vary', 'Cookie'); return response; });
  return { read: request => run(request, false), create: request => run(request, true) };
}
