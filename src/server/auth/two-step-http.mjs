// The second step of staff sign-in: a six-digit code from an authenticator app (docs/STAFF_SIGN_IN.md).
// Supabase keeps the secret and checks the codes. A session that has passed carries aal2.
import { API_ROUTE_TEMPLATES, apiResult, withApiBoundary } from '../http/api-boundary.mjs';
import { passwordPath, recentlyProvedEmail } from './account-http.mjs';
import { defaultWorkspace, fault, readJson, safeReturnPath, strictObject, verifiedFactor } from './http.mjs';

export const STAFF_STEP_MESSAGE = 'Staff pages need the code from your phone. Sign in again to enter it.';
const INVALID = 'Check the code.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const privateHeaders = { headers: { Vary: 'Cookie' } };

function unavailable() {
  fault('AUTH_UNAVAILABLE', 503, 'We couldn’t check that just now. Please try again.', { retryable: true });
}

export function createTwoStepHandlers(dependencies, boundaryOptions = {}) {
  const now = boundaryOptions.now ?? Date.now;

  async function account() {
    const client = await dependencies.connect();
    const { data, error } = await client.auth.getUser();
    if (error?.status >= 500) unavailable();
    if (error || !data?.user) fault('UNAUTHENTICATED', 401, 'Sign in to continue.');
    const verified = await client.auth.getClaims();
    if (verified.error || verified.data?.claims?.sub !== data.user.id) fault('UNAUTHENTICATED', 401, 'Sign in to continue.');
    return { client, user: data.user, claims: verified.data.claims, factor: verifiedFactor(data.user) };
  }
  async function requireStaff({ client, user }) {
    const roles = await client.from('user_roles').select('role').eq('user_id', user.id).eq('role', 'admin');
    if (roles.error) unavailable();
    if (!roles.data?.length) fault('FORBIDDEN', 403, 'Only Skycar staff need a code.');
  }
  // A password alone must not be enough to connect a phone: the emailed link shows who owns the account.
  const emailProved = claims => recentlyProvedEmail(claims, Math.floor(now() / 1000));
  function requireNew(access) {
    if (access.factor) fault('ALREADY_SET_UP', 409, 'Your phone is already set up. Enter its code instead.');
    if (!emailProved(access.claims)) fault('LINK_REQUIRED', 403, 'Open a fresh link from your email first.');
  }

  return {
    /** What this person has to do next: enter a code, set up a phone, prove their email first, or nothing. */
    state(request) {
      return withApiBoundary(request, API_ROUTE_TEMPLATES.authTwoStep, async () => {
        const access = await account();
        if (await dependencies.textCode?.(access.claims)) return apiResult({ step: 'text' }, privateHeaders);
        if (access.claims.aal === 'aal2') return apiResult({ step: 'done' }, privateHeaders);
        if (access.factor) return apiResult({ step: 'code' }, privateHeaders);
        await requireStaff(access);
        return apiResult({ step: emailProved(access.claims) ? 'setup' : 'email' }, privateHeaders);
      }, boundaryOptions);
    },

    /** Starts connecting a phone. It counts only once a code from it has been checked. */
    start(request) {
      return withApiBoundary(request, API_ROUTE_TEMPLATES.authTwoStep, async () => {
        strictObject(await readJson(request, INVALID), [], INVALID);
        const access = await account();
        await requireStaff(access);
        requireNew(access);
        for (const old of access.user.factors ?? []) await access.client.auth.mfa.unenroll({ factorId: old.id });
        const { data, error } = await access.client.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Skycar staff phone', issuer: 'Skycar' });
        if (error || !data?.totp?.secret) unavailable();
        return apiResult({ factor: data.id, secret: data.totp.secret, link: data.totp.uri, picture: data.totp.qr_code }, privateHeaders);
      }, boundaryOptions);
    },

    check(request) {
      return withApiBoundary(request, API_ROUTE_TEMPLATES.authTwoStep, async () => {
        const input = strictObject(await readJson(request, INVALID), ['code', 'factor', 'flow', 'next'], INVALID);
        const next = safeReturnPath(input.next, null);
        const code = typeof input.code === 'string' ? input.code.replace(/\s/g, '') : '';
        if (!/^[0-9]{6}$/.test(code)) fault('VALIDATION_FAILED', 400, 'Enter the 6 numbers from your codes app.');
        if ((input.factor !== undefined && !UUID.test(input.factor)) || ![undefined, 'signup', 'recovery'].includes(input.flow)) {
          fault('VALIDATION_FAILED', 400, INVALID);
        }
        const access = await account();
        let factorId = access.factor?.id;
        if (input.factor !== undefined) {
          await requireStaff(access);
          requireNew(access);
          factorId = access.user.factors?.find(factor => factor.id === input.factor)?.id;
        }
        if (!factorId) fault('NOT_SET_UP', 409, 'Your phone isn’t set up yet. Refresh this page to start again.');
        const { error } = await access.client.auth.mfa.challengeAndVerify({ factorId, code });
        if (error?.status === 429) fault('RATE_LIMITED', 429, 'Too many tries. Wait a minute, then enter a new code.');
        if (['mfa_verification_failed', 'mfa_verification_rejected', 'mfa_challenge_expired'].includes(error?.code)) {
          fault('CODE_WRONG', 400, 'That code didn’t work. Wait for the next one and try again.');
        }
        if (error) unavailable();
        const redirectTo = input.flow ? passwordPath(input.flow, next) : next ?? await defaultWorkspace(access.client, access.user);
        return apiResult({ redirectTo }, privateHeaders);
      }, boundaryOptions);
    },
  };
}
