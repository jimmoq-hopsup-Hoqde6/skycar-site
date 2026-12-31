import { MEMBERSHIP_ACTIONS, readMembership, readMemberships } from '../../domain/technician/membership.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const INVALID = 'Choose what to do with this membership.';
const errors = {
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'This account can’t do that.'],
  VALIDATION_FAILED: [400, INVALID],
  MEMBERSHIP_CHANGED: [409, 'This membership has changed. Check it below, then try again.'],
};

export function membershipFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code])
    : new ApiFault('MEMBERSHIP_UNAVAILABLE', 503, 'Memberships could not be loaded or saved. Please try again.');
}

/**
 * `read()` and `change(action, account)` return `{ account, data }` for the signed-in technician only.
 * `list()` returns every technician, for Skycar staff.
 */
export function createMembershipHandlers(dependencies, options = {}) {
  const boundary = async (request, route, action) => {
    const response = await withApiBoundary(request, route, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  const checked = (read, data) => { try { return read(data); } catch { throw membershipFault('UNAVAILABLE'); } };
  const own = result => apiResult(checked(readMembership, result.data), { headers: { 'X-Skycar-Account': result.account } });
  return {
    read: request => boundary(request, API_ROUTE_TEMPLATES.technicianMembership, async () => own(await dependencies.read())),
    change: request => boundary(request, API_ROUTE_TEMPLATES.technicianMembership, async () => {
      const body = strictObject(await readJson(request, INVALID), ['action'], INVALID);
      const account = request.headers.get('x-skycar-account');
      if (!account || !MEMBERSHIP_ACTIONS.includes(body.action)) throw membershipFault('VALIDATION_FAILED');
      return own(await dependencies.change(body.action, account));
    }),
    list: request => boundary(request, API_ROUTE_TEMPLATES.operationsMemberships, async () => apiResult({ technicians: checked(readMemberships, await dependencies.list()) })),
  };
}
