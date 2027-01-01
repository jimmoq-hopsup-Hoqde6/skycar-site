import { readOwnLevel } from '../../domain/technician/levels.mjs';
import { ApiFault, API_ROUTE_TEMPLATES, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const errors = {
  UNAUTHENTICATED: [401, 'Sign in with your linked technician account.'],
  FORBIDDEN: [403, 'An active linked technician account is required.'],
  NOT_FOUND: [404, 'Technician levels aren’t open yet.'],
};
export function levelsFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code]) : new ApiFault('TECHNICIAN_UNAVAILABLE', 503, 'Your level could not be loaded. Please try again.');
}

/** `read()` returns `{ account, data }` for the signed-in technician only. */
export function createLevelsHandler(read, options = {}) {
  return async request => {
    const response = await withApiBoundary(request, API_ROUTE_TEMPLATES.technicianLevel, async () => {
      const { account, data } = await read();
      let own;
      try { own = readOwnLevel(data); } catch { throw levelsFault('UNAVAILABLE'); }
      return apiResult(own, { headers: { 'X-Skycar-Account': account } });
    }, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
}
