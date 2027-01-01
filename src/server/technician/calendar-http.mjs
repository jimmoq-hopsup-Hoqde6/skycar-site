import { isTrustedWriteOrigin } from '../http/request-origin.mjs';
import { ApiFault, API_ROUTE_TEMPLATES, apiResult, withApiBoundary } from '../http/api-boundary.mjs';
import { readCalendarCommand, readTechnicianCalendar } from '../../domain/technician/calendar.mjs';

const MAX_BODY = 1024;
export const CALENDAR_DAYS = [14, 28, 56, 91];

export function calendarFault(code) {
  const errors = {
    UNAUTHENTICATED: [401, 'Sign in with your linked technician account.'],
    FORBIDDEN: [403, 'An active linked technician account is required.'],
    NOT_FOUND: [404, 'No active linked technician profile is available for this account.'],
    VALIDATION_FAILED: [400, 'Choose a day from today, or a time that lasts at least 15 minutes.'],
    CSRF_FAILED: [403, 'Change your calendar from Skycar.'],
    IDEMPOTENCY_CONFLICT: [409, 'Your calendar has changed. Refresh and try again.'],
    TOO_MANY_BLOCKS: [409, 'You have too many blocked times saved. Block several days together, or change your usual hours.'],
  };
  const [status, message] = errors[code] || [503, 'Your calendar could not be loaded or saved. Please try again.'];
  return new ApiFault(Object.hasOwn(errors, code) ? code : 'TECHNICIAN_UNAVAILABLE', status, message);
}

/** `read(days)` and `change(command, account, days)` return `{ account, data }` for the signed-in technician only.
 * Both answer with the calendar as it now stands. */
export function createCalendarHandlers(dependencies, options = {}) {
  const boundary = async (request, action) => {
    const response = await withApiBoundary(request, API_ROUTE_TEMPLATES.technicianCalendar, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  const days = request => {
    const value = Number(new URL(request.url).searchParams.get('days') ?? CALENDAR_DAYS[0]);
    if (!CALENDAR_DAYS.includes(value)) throw calendarFault('VALIDATION_FAILED');
    return value;
  };
  const reply = result => {
    let data;
    try { data = readTechnicianCalendar(result.data); } catch { throw calendarFault('UNAVAILABLE'); }
    return apiResult(data, { headers: { 'X-Skycar-Account': result.account } });
  };
  return {
    read: request => boundary(request, async () => reply(await dependencies.read(days(request)))),
    change: request => boundary(request, async () => {
      if (!isTrustedWriteOrigin(request, options.origin)) throw calendarFault('CSRF_FAILED');
      const shown = days(request), account = request.headers.get('x-skycar-account');
      if (!account || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' ||
        Number(request.headers.get('content-length') ?? 0) > MAX_BODY) throw calendarFault('VALIDATION_FAILED');
      let command;
      try {
        const body = await request.text();
        if (body.length > MAX_BODY) throw new Error();
        command = readCalendarCommand(JSON.parse(body));
      } catch { throw calendarFault('VALIDATION_FAILED'); }
      return reply(await dependencies.change(command, account, shown));
    }),
  };
}
