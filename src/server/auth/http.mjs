import { isTrustedWriteOrigin } from '../http/request-origin.mjs';
import {
  API_ROUTE_TEMPLATES,
  ApiFault,
  apiResult,
  withApiBoundary,
} from '../http/api-boundary.mjs';

const MAX_BODY_BYTES = 8192;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const JOURNEY_RETURN_PATH = /^\/care\/journey\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPERATIONS_RETURN_PATHS = ['/operations/care', '/operations/dashboard', '/operations/news', '/operations/technicians', '/operations/vouchers'];
const SAFE_RETURN_ROOTS = ['/auth/two-step', '/garage', '/care/request', '/care/requests', '/care/technicians', '/technician'];

export function fault(code, status, message, options = {}) {
  throw new ApiFault(code, status, message, options);
}

function requireSameOrigin(request) {
  if (!isTrustedWriteOrigin(request)) fault('CSRF_FAILED', 403, 'Submit this request from Skycar.');
}

export async function readJson(request, invalidMessage = 'Check the sign-in details.') {
  requireSameOrigin(request);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    fault('UNSUPPORTED_MEDIA_TYPE', 415, 'Use application/json.');
  }

  const reader = request.body?.getReader();
  if (!reader) fault('VALIDATION_FAILED', 400, invalidMessage);
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY_BYTES) {
        await reader.cancel();
        fault('PAYLOAD_TOO_LARGE', 413, 'Request body is too large.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }

  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { fault('VALIDATION_FAILED', 400, invalidMessage); }
}

export function strictObject(value, keys, invalidMessage = 'Check the sign-in details.') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fault('VALIDATION_FAILED', 400, invalidMessage);
  }
  const actual = Object.keys(value);
  if (actual.some(key => !keys.includes(key))) {
    fault('VALIDATION_FAILED', 400, invalidMessage);
  }
  return value;
}

export function safeReturnPath(value, fallback = '/garage') {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string' || value.length > 512 || !value.startsWith('/')
    || value.startsWith('//') || value.includes('\\') || /[\u0000-\u001f\u007f]/.test(value)) {
    fault('VALIDATION_FAILED', 400, 'Choose a valid Skycar return page.');
  }
  let parsed;
  try { parsed = new URL(value, 'https://skycar.invalid'); }
  catch { fault('VALIDATION_FAILED', 400, 'Choose a valid Skycar return page.'); }
  if (parsed.origin !== 'https://skycar.invalid'
    || !(OPERATIONS_RETURN_PATHS.includes(parsed.pathname)
      || JOURNEY_RETURN_PATH.test(parsed.pathname)
      || SAFE_RETURN_ROOTS.some(root => parsed.pathname === root || parsed.pathname.startsWith(`${root}/`)))) {
    fault('VALIDATION_FAILED', 400, 'Choose a valid Skycar return page.');
  }
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

// Returns '' when the value is not a usable email address.
export function normalizedEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.length >= 3 && email.length <= 320 && EMAIL_PATTERN.test(email) ? email : '';
}

function signInInput(value) {
  const input = strictObject(value, ['email', 'password', 'next']);
  const email = normalizedEmail(input.email);
  const password = typeof input.password === 'string' ? input.password : '';
  if (!email || password.length < 1 || password.length > 1024) {
    fault('VALIDATION_FAILED', 400, 'Check the sign-in details.');
  }
  return { email, password, redirectTo: safeReturnPath(input.next, null) };
}

const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WORKSPACE_ROLES = new Set(['customer', 'technician', 'fleet_member', 'fleet_admin', 'admin']);

export async function defaultWorkspace(client, signedInUser) {
  function unavailable() {
    fault('AUTH_UNAVAILABLE', 503, 'Unable to open your workspace. Please try again.', { retryable: true });
  }
  try {
    const verified = await client.auth.getUser();
    const user = verified?.data?.user;
    if (verified?.error || !user || typeof user.id !== 'string' || !USER_ID_PATTERN.test(user.id)
      || signedInUser?.id !== user.id) unavailable();
    const result = await client.from('user_roles').select('user_id,role').eq('user_id', user.id);
    if (result?.error || !Array.isArray(result?.data) || result.data.length > 100) unavailable();
    const roles = new Set();
    for (const row of result.data) {
      if (!row || typeof row !== 'object' || Array.isArray(row)
        || row.user_id !== user.id || typeof row.role !== 'string' || !WORKSPACE_ROLES.has(row.role)) unavailable();
      roles.add(row.role);
    }
    return roles.has('admin') ? '/operations/care' : roles.has('technician') ? '/technician/jobs' : '/garage';
  } catch {
    unavailable();
  }
}

// The authenticator app this person has finished setting up, if any.
export function verifiedFactor(user) {
  return Array.isArray(user?.factors) ? user.factors.find(factor => factor?.factor_type === 'totp' && factor.status === 'verified') : undefined;
}

export function twoStepPath(next, flow) {
  const query = new URLSearchParams();
  if (flow) query.set('flow', flow);
  if (next) query.set('next', next);
  return query.size ? `/auth/two-step?${query}` : '/auth/two-step';
}

export function createAuthHandlers(dependencies, boundaryOptions = {}) {
  return {
    signIn(request) {
      return withApiBoundary(request, API_ROUTE_TEMPLATES.authSignIn, async () => {
        const { email, password, redirectTo } = signInInput(await readJson(request));
        const client = await dependencies.connect();
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        // Supabase reports this only after the password matched, so it reveals nothing to a guesser.
        if (error?.code === 'email_not_confirmed') {
          fault('EMAIL_NOT_CONFIRMED', 403, 'Open the link in your Skycar email first. For a new link, choose “Forgot your password?”.');
        }
        if (error) fault('INVALID_CREDENTIALS', 401, 'Email or password is incorrect.');
        const destination = redirectTo ?? await defaultWorkspace(client, data?.user);
        // Technicians enter a code we text them, once on each phone.
        if (await dependencies.textCodeNeeded?.(data) && !destination.startsWith('/auth/two-step')) {
          return apiResult({ redirectTo: twoStepPath(destination) }, { headers: { Vary: 'Cookie' } });
        }
        // Whoever has set up a phone enters its code. Once the setting is on, staff without one are taken to set it up.
        const second = verifiedFactor(data?.user)
          || (dependencies.staffStepRequired?.() && await defaultWorkspace(client, data?.user) === '/operations/care');
        if (second && !destination.startsWith('/auth/two-step')) {
          return apiResult({ redirectTo: twoStepPath(destination) }, { headers: { Vary: 'Cookie' } });
        }
        return apiResult({ redirectTo: destination }, { headers: { Vary: 'Cookie' } });
      }, boundaryOptions);
    },

    signOut(request) {
      return withApiBoundary(request, API_ROUTE_TEMPLATES.authSignOut, async () => {
        const body = strictObject(await readJson(request), []);
        if (Object.keys(body).length) fault('VALIDATION_FAILED', 400, 'Check the sign-out request.');
        const client = await dependencies.connect();
        const { error } = await client.auth.signOut({ scope: 'local' });
        if (error) fault('SIGN_OUT_FAILED', 503, 'Unable to sign out. Please try again.', { retryable: true });
        return apiResult({ redirectTo: '/auth/sign-in' }, { headers: { Vary: 'Cookie' } });
      }, boundaryOptions);
    },
  };
}
