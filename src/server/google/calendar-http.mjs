import { randomBytes, timingSafeEqual } from 'node:crypto';
import { isTrustedWriteOrigin } from '../http/request-origin.mjs';
import { ApiFault, API_ROUTE_TEMPLATES, apiResult, withApiBoundary } from '../http/api-boundary.mjs';
import { readGoogleCalendar } from '../../domain/technician/google-calendar.mjs';

const COOKIE = 'skycar_google_state';
const COOKIE_PATH = '/api/v1/technician/google-calendar';
const PAGE = '/technician/availability';

export function googleFault(code) {
  const errors = {
    UNAUTHENTICATED: [401, 'Sign in with your linked technician account.'],
    FORBIDDEN: [403, 'An active linked technician account is required.'],
    NOT_FOUND: [404, 'No active linked technician profile is available for this account.'],
    CSRF_FAILED: [403, 'Change this from Skycar.'],
    VALIDATION_FAILED: [400, 'Choose connect, check or disconnect.'],
    SWITCHED_OFF: [409, 'Google Calendar isn’t available yet.'],
  };
  const [status, message] = errors[code] || [503, 'Google Calendar could not be reached. Please try again.'];
  return new ApiFault(Object.hasOwn(errors, code) ? code : 'GOOGLE_CALENDAR_UNAVAILABLE', status, message);
}

const same = (a, b) => { const [x, y] = [Buffer.from(a), Buffer.from(b)]; return x.length === y.length && timingSafeEqual(x, y); };
const cookie = (value, seconds, secure) => `${COOKIE}=${value}; Path=${COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`;

/** `calendar` does the work for the signed-in technician: mode, account, status, connectPractice, consentUrl, finish, check, disconnect. */
export function createGoogleCalendarHandlers(calendar, options = {}) {
  const boundary = async (request, action) => {
    const response = await withApiBoundary(request, API_ROUTE_TEMPLATES.technicianGoogleCalendar, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  const reply = async (account, extra = {}, headers = {}) => {
    const mode = calendar.mode();
    // Also while switched off, so someone already connected can still disconnect.
    const saved = await calendar.status(account);
    let data;
    try { data = readGoogleCalendar({ available: mode !== 'off', practice: mode === 'practice', connection: saved, ...extra }); } catch { throw googleFault('UNAVAILABLE'); }
    return apiResult(data, { headers: { 'X-Skycar-Account': account, ...headers } });
  };
  return {
    read: request => boundary(request, async () => reply(await calendar.account())),
    change: request => boundary(request, async () => {
      if (!isTrustedWriteOrigin(request, options.origin)) throw googleFault('CSRF_FAILED');
      let action;
      try { const body = JSON.parse((await request.text()).slice(0, 200)); if (Object.keys(body).length === 1) action = body.action; } catch { /* refused below */ }
      if (!['connect', 'check', 'disconnect'].includes(action)) throw googleFault('VALIDATION_FAILED');
      const account = await calendar.account(request.headers.get('x-skycar-account') ?? '');
      if (action === 'disconnect') { await calendar.disconnect(account); return reply(account); }
      if (calendar.mode() === 'off') throw googleFault('SWITCHED_OFF');
      if (action === 'check') { await calendar.check(account); return reply(account); }
      if (calendar.mode() === 'practice') { await calendar.connectPractice(account); return reply(account); }
      await calendar.status(account); // Only a linked, active technician is sent to Google.
      const state = randomBytes(32).toString('base64url');
      return reply(account, { url: calendar.consentUrl(state) }, { 'Set-Cookie': cookie(`${state}.${account}`, 600, calendar.secure()) });
    }),
    /** Where Google sends the technician back. Always ends on the availability page, saying how it went. */
    callback: async request => {
      const params = new URL(request.url).searchParams;
      const back = outcome => new Response(null, { status: 303, headers: { Location: `${PAGE}?google=${outcome}`, 'Set-Cookie': cookie('', 0, calendar.secure()), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
      try {
        const saved = (request.headers.get('cookie') ?? '').split(/;\s*/).find(part => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? '';
        const [state, account] = saved.split('.');
        if (calendar.mode() !== 'on' || !state || !account || !same(state, params.get('state') ?? '')) return back('failed');
        if (params.has('error')) return back('cancelled');
        const code = params.get('code');
        if (!code || code.length > 2000) return back('failed');
        await calendar.account(account); // The same technician must still be signed in.
        return back(await calendar.finish(account, code) ? 'connected' : 'partial');
      } catch { console.warn(JSON.stringify({ event: 'google_calendar_connect_failed' })); return back('failed'); }
    },
  };
}
