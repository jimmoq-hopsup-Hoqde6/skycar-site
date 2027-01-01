import { isTrustedWriteOrigin } from '../http/request-origin.mjs';
import { ApiFault, API_ROUTE_TEMPLATES, apiResult, withApiBoundary } from '../http/api-boundary.mjs';
import { readTravel, readTravelCommand } from '../../domain/technician/travel.mjs';

const MAX_BODY = 1024;

export function travelFault(code) {
  const errors = {
    UNAUTHENTICATED: [401, 'Sign in with your linked technician account.'],
    FORBIDDEN: [403, 'An active linked technician account is required.'],
    VALIDATION_FAILED: [400, 'Enter a postcode in Adelaide or the Adelaide Hills, and choose a distance. If you start from outside that area, use the nearest postcode inside it.'],
    CSRF_FAILED: [403, 'Save your distance from Skycar.'],
  };
  const [status, message] = errors[code] || [503, 'Your distance could not be loaded or saved. Please try again.'];
  return new ApiFault(Object.hasOwn(errors, code) ? code : 'TECHNICIAN_UNAVAILABLE', status, message);
}

/** `read()` and `save(travel, account)` return `{ account, data }` for the signed-in technician only. */
export function createTravelHandlers(dependencies, options = {}) {
  const boundary = async (request, action) => {
    const response = await withApiBoundary(request, API_ROUTE_TEMPLATES.technicianTravel, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  const reply = result => {
    let data;
    try { data = readTravel(result.data); } catch { throw travelFault('UNAVAILABLE'); }
    return apiResult(data, { headers: { 'X-Skycar-Account': result.account } });
  };
  return {
    read: request => boundary(request, async () => reply(await dependencies.read())),
    save: request => boundary(request, async () => {
      if (!isTrustedWriteOrigin(request, options.origin)) throw travelFault('CSRF_FAILED');
      const account = request.headers.get('x-skycar-account');
      if (!account || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' ||
        Number(request.headers.get('content-length') ?? 0) > MAX_BODY) throw travelFault('VALIDATION_FAILED');
      let travel;
      try {
        const body = await request.text();
        if (body.length > MAX_BODY) throw new Error();
        travel = readTravelCommand(JSON.parse(body));
      } catch { throw travelFault('VALIDATION_FAILED'); }
      return reply(await dependencies.save(travel, account));
    }),
  };
}
