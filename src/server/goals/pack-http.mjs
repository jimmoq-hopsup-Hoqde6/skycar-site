import { checkAddress, readPacks } from '../../domain/goals/pack.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVALID = 'Check the address, then try again.';
const errors = {
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'This account can’t do that.'],
  NOT_FOUND: [404, 'This technician hasn’t asked for a pack.'],
  NOT_EARNED: [409, 'This reward isn’t unlocked yet.'],
  ALREADY_SENT: [409, 'Your reward has been sent already.'],
  ADDRESS_CHANGED: [409, 'The address has changed. Check the new one before you post the pack.'],
  VALIDATION_FAILED: [400, INVALID],
};

export function packFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code]) : new ApiFault('PACK_UNAVAILABLE', 503, 'That could not be loaded or saved. Please try again.');
}

/** `ask(account, address)` is for the signed-in technician; `list()` and `sent(expert, askedAt)` for Skycar staff. */
export function createPackHandlers({ on, ask, list, sent }, options = {}) {
  const boundary = async (request, route, action) => {
    const response = await withApiBoundary(request, route, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  return {
    ask: request => boundary(request, API_ROUTE_TEMPLATES.technicianGoals, async () => {
      const body = strictObject(await readJson(request, INVALID), ['name', 'street', 'suburb', 'state', 'postcode'], INVALID);
      const account = request.headers.get('x-skycar-account');
      if (!on() || !account) throw packFault('VALIDATION_FAILED');
      const { address, errors: fieldErrors } = checkAddress(body);
      if (!address) throw new ApiFault('VALIDATION_FAILED', 400, INVALID, { fieldErrors });
      await ask(account, address);
      return apiResult({ saved: true });
    }),
    list: request => boundary(request, API_ROUTE_TEMPLATES.operationsTechnicianPacks, async () => {
      const data = await list();
      let packs;
      try { packs = readPacks(data); } catch { throw packFault('UNAVAILABLE'); }
      return apiResult({ on: on(), packs });
    }),
    sent: request => boundary(request, API_ROUTE_TEMPLATES.operationsTechnicianPacks, async () => {
      const body = strictObject(await readJson(request, INVALID), ['expert_id', 'asked_at'], INVALID);
      if (typeof body.expert_id !== 'string' || !UUID.test(body.expert_id) || typeof body.asked_at !== 'string' || !Number.isFinite(Date.parse(body.asked_at))) throw packFault('NOT_FOUND');
      await sent(body.expert_id, body.asked_at);
      return apiResult({ saved: true });
    }),
  };
}
