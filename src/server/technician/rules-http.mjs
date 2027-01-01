import { readRulesAgreement, readRulesAgreements, TECHNICIAN_RULES } from '../../domain/technician/rules.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const INVALID = 'Tick the box to agree to Skycar’s rules.';
const errors = {
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'This account can’t do that.'],
  VALIDATION_FAILED: [400, INVALID],
  RULES_CHANGED: [409, 'The rules have changed. Refresh this page and read them again.'],
};

export function rulesFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code])
    : new ApiFault('RULES_UNAVAILABLE', 503, 'Skycar’s rules could not be loaded or saved. Please try again.');
}

/** `read()` and `agree(account)` return `{ account, data }` for the signed-in technician only. `list()` is for Skycar staff. */
export function createRulesHandlers({ read, agree, list }, options = {}) {
  const boundary = async (request, route, action) => {
    const response = await withApiBoundary(request, route, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  const checked = (reader, data) => { try { return reader(data); } catch { throw rulesFault('UNAVAILABLE'); } };
  const own = ({ account, data }) => apiResult(checked(readRulesAgreement, data), { headers: { 'X-Skycar-Account': account } });
  return {
    read: request => boundary(request, API_ROUTE_TEMPLATES.technicianRules, async () => own(await read())),
    agree: request => boundary(request, API_ROUTE_TEMPLATES.technicianRules, async () => {
      const body = strictObject(await readJson(request, INVALID), ['version'], INVALID);
      const account = request.headers.get('x-skycar-account');
      if (!account || typeof body.version !== 'string') throw rulesFault('VALIDATION_FAILED');
      // They must have read the words that are saved.
      if (body.version !== TECHNICIAN_RULES.version) throw rulesFault('RULES_CHANGED');
      return own(await agree(account));
    }),
    list: request => boundary(request, API_ROUTE_TEMPLATES.operationsTechnicianRules, async () => apiResult({ technicians: checked(readRulesAgreements, await list()) })),
  };
}
