// Self-service accounts: sign-up, password reset, emailed links and choosing a password.
// Sign-up asks for an email only. The password is chosen after the emailed link proves who owns the
// address, so nobody can pre-register someone else's email with a password they know.
import { API_ROUTE_TEMPLATES, apiResult, withApiBoundary } from '../http/api-boundary.mjs';
import { defaultWorkspace, fault, normalizedEmail, readJson, safeReturnPath, strictObject, twoStepPath, verifiedFactor } from './http.mjs';

export const PASSWORD_MIN_LENGTH = 10;
const PASSWORD_MAX_BYTES = 72; // bcrypt ignores anything longer; Supabase rejects it.
const EMAIL_PROOF_MAX_AGE_SECONDS = 60 * 60;
const EMAIL_PROOF_METHODS = new Set(['otp', 'magiclink', 'recovery', 'email/signup']);
const LINK_TOKEN = /^[A-Za-z0-9_-]{16,512}$/;
const INVALID = 'Check the account details.';
const privateHeaders = { headers: { Vary: 'Cookie' } };

function emailInput(value, keys) {
  const input = strictObject(value, keys, INVALID);
  const email = normalizedEmail(input.email);
  if (!email) fault('VALIDATION_FAILED', 400, 'Enter a valid email address.');
  return { email, next: safeReturnPath(input.next, null) };
}

// readJson has already required the Origin header to equal Skycar's own public origin.
function emailLink(request, flow, next, token) {
  const url = new URL('/auth/confirm', request.headers.get('origin'));
  url.searchParams.set('flow', flow);
  if (next) url.searchParams.set('next', next);
  url.searchParams.set('token_hash', token);
  return url.href;
}

export function passwordPath(flow, next) {
  const query = new URLSearchParams({ flow });
  if (next) query.set('next', next);
  return `/auth/update-password?${query}`;
}

function unavailable() {
  fault('AUTH_UNAVAILABLE', 503, 'We couldn’t send your email just now. Please try again shortly.', { retryable: true });
}

export function recentlyProvedEmail(claims, nowSeconds) {
  return Array.isArray(claims?.amr) && claims.amr.some(entry => EMAIL_PROOF_METHODS.has(entry?.method)
    && Number.isFinite(entry.timestamp) && nowSeconds - entry.timestamp <= EMAIL_PROOF_MAX_AGE_SECONDS);
}

export function createAccountHandlers(dependencies, boundaryOptions = {}) {
  const now = boundaryOptions.now ?? Date.now;
  const logger = boundaryOptions.logger ?? console;
  const requireOpen = () => {
    if (!dependencies.enabled()) fault('ACCOUNTS_CLOSED', 403, 'Skycar accounts aren’t open for self-service yet.');
  };
  // Counted before looking anyone up, so the answer is the same with or without an account.
  async function requireAllowance(request, email) {
    // Vercel owns this header, so a visitor can't choose it.
    const address = request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim() || 'unknown';
    let taken;
    try { taken = await dependencies.take(email, address); } catch { unavailable(); }
    if (taken === 'ok') return;
    logger.error(JSON.stringify({ event: 'account_email_limit', limit: taken }));
    if (taken === 'total_reached') unavailable();
    fault('RATE_LIMITED', 429, 'We’ve already sent several emails. Check your inbox and spam folder, or try again tomorrow.');
  }

  return {
    signUp(request) {
      return withApiBoundary(request, API_ROUTE_TEMPLATES.authSignUp, async () => {
        const { email, next } = emailInput(await readJson(request, INVALID), ['email', 'next']);
        requireOpen();
        await requireAllowance(request, email);
        // One call for everyone: Supabase creates the account if there is none, with a random password that is
        // replaced after the link. The page's answer is the same either way; only the email says which it was.
        let sent = false;
        try {
          const { data, error } = await dependencies.links().generateLink({ type: 'magiclink', email });
          if (error || !data?.properties?.hashed_token) throw new Error('no link');
          const existing = Boolean(data.user?.email_confirmed_at);
          const link = emailLink(request, existing ? 'recovery' : 'signup', next, data.properties.hashed_token);
          sent = await dependencies.sendEmail({ kind: existing ? 'existing' : 'signup', to: email, link });
        } catch { logger.error(JSON.stringify({ event: 'account_email_not_sent', kind: 'signup', reason: 'LINK_UNAVAILABLE' })); }
        if (!sent) unavailable();
        return apiResult({ emailSent: true }, privateHeaders);
      }, boundaryOptions);
    },

    requestReset(request) {
      return withApiBoundary(request, API_ROUTE_TEMPLATES.authPasswordReset, async () => {
        const { email, next } = emailInput(await readJson(request, INVALID), ['email', 'next']);
        requireOpen();
        await requireAllowance(request, email);
        // Done after the reply: only real accounts get an email, and neither the answer nor its speed may show that.
        dependencies.later(async () => {
          try {
            const { data, error } = await dependencies.links().generateLink({ type: 'recovery', email });
            if (error?.code === 'user_not_found') return;
            if (error || !data?.properties?.hashed_token) throw new Error('no link');
            await dependencies.sendEmail({ kind: 'recovery', to: email, link: emailLink(request, 'recovery', next, data.properties.hashed_token) });
          } catch { logger.error(JSON.stringify({ event: 'account_email_not_sent', kind: 'recovery', reason: 'LINK_UNAVAILABLE' })); }
        });
        return apiResult({ emailSent: true }, privateHeaders);
      }, boundaryOptions);
    },

    // Called by a button, not by opening the page: mail scanners that open links must not use them up.
    confirm(request) {
      return withApiBoundary(request, API_ROUTE_TEMPLATES.authConfirm, async () => {
        const input = strictObject(await readJson(request, INVALID), ['flow', 'token_hash', 'code', 'next'], INVALID);
        const next = safeReturnPath(input.next, null);
        const token = input.token_hash ?? input.code;
        if (!['signup', 'recovery'].includes(input.flow) || (input.token_hash === undefined) === (input.code === undefined)
          || typeof token !== 'string' || !LINK_TOKEN.test(token)) {
          fault('VALIDATION_FAILED', 400, 'This link is incomplete. Open it again from your email.');
        }
        const client = await dependencies.connect();
        const { data, error } = input.code === undefined
          ? await client.auth.verifyOtp({ token_hash: token, type: input.flow === 'signup' ? 'email' : 'recovery' })
          : await client.auth.exchangeCodeForSession(token);
        if (error?.status >= 500 || error?.status === 0) {
          fault('AUTH_UNAVAILABLE', 503, 'We couldn’t check your link just now. Please try again.', { retryable: true });
        }
        if (error || !data?.session) {
          fault('LINK_INVALID', 410, 'This link has expired or was already used. Request a new one.');
        }
        // Supabase refuses a new password until the phone code is in, so ask for it first.
        // Technicians also enter the code we text them, so an opened inbox isn't enough either.
        const codeFirst = verifiedFactor(data.session.user ?? data.user) || await dependencies.textCodeNeeded?.(data);
        return apiResult({ redirectTo: codeFirst ? twoStepPath(next, input.flow) : passwordPath(input.flow, next) }, privateHeaders);
      }, boundaryOptions);
    },

    updatePassword(request) {
      return withApiBoundary(request, API_ROUTE_TEMPLATES.authPassword, async () => {
        const input = strictObject(await readJson(request, INVALID), ['password', 'next'], INVALID);
        const next = safeReturnPath(input.next, null);
        const password = typeof input.password === 'string' ? input.password : '';
        if (password.length < PASSWORD_MIN_LENGTH) {
          fault('WEAK_PASSWORD', 400, `Use at least ${PASSWORD_MIN_LENGTH} characters.`);
        }
        if (Buffer.byteLength(password) > PASSWORD_MAX_BYTES) fault('WEAK_PASSWORD', 400, 'Use a shorter password (72 characters at most).');
        const client = await dependencies.connect();
        const verified = await client.auth.getClaims();
        // A signed-in browser alone is not enough: the emailed link must have been used recently.
        if (verified.error || !verified.data?.claims?.sub
          || !recentlyProvedEmail(verified.data.claims, Math.floor(now() / 1000))) {
          fault('LINK_REQUIRED', 403, 'Open a fresh link from your email before choosing a password.');
        }
        if (await dependencies.textCodeMissing?.(verified.data.claims)) fault('TWO_STEP_REQUIRED', 403, 'Open a fresh link from your email and enter the code we text you first.');
        const { data, error } = await client.auth.updateUser({ password });
        if (error?.code === 'weak_password') fault('WEAK_PASSWORD', 400, 'That password is too easy to guess. Try a longer or less common one.');
        if (error?.code === 'same_password') fault('SAME_PASSWORD', 400, 'That’s already your password. Choose a new one, or sign in.');
        if (error?.code === 'insufficient_aal') fault('TWO_STEP_REQUIRED', 403, 'Open a fresh link from your email and enter the code from your phone first.');
        if (error) fault('AUTH_UNAVAILABLE', 503, 'We couldn’t save your password. Please try again.', { retryable: true });
        // The password is saved from here on, so later problems must not be reported as a failure.
        try { await client.auth.signOut({ scope: 'others' }); } catch { /* Other devices stay signed in until they expire. */ }
        let redirectTo = next;
        if (!redirectTo) {
          try { redirectTo = await defaultWorkspace(client, data?.user); } catch { redirectTo = '/garage'; }
        }
        return apiResult({ redirectTo }, privateHeaders);
      }, boundaryOptions);
    },
  };
}
