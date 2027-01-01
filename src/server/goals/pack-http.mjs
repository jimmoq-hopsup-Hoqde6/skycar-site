import { checkAddress, readPacks } from '../../domain/goals/pack.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVALID = 'Check the address, then try again.';
const errors = {
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'This account can’t do that.'],
  NOT_FOUND: [404, 'There is nothing to post for this person.'],
  NOT_EARNED: [409, 'This isn’t unlocked yet.'],
  ALREADY_SENT: [409, 'It has been sent already.'],
  ADDRESS_CHANGED: [409, 'The address has changed. Check the new one before you post it.'],
  VALIDATION_FAILED: [400, INVALID],
};

export function packFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code]) : new ApiFault('PACK_UNAVAILABLE', 503, 'That could not be loaded or saved. Please try again.');
}

/** @typedef {typeof API_ROUTE_TEMPLATES[keyof typeof API_ROUTE_TEMPLATES]} Route */
/** `ask(account, address, gift)` is for the signed-in technician or customer, who may have `gifts` to choose from; `list()` and `sent(person, askedAt)` for Skycar staff. */
export function createPackHandlers({ on, ask, list, sent, gifts = 1, own = /** @type {Route} */ (API_ROUTE_TEMPLATES.technicianGoals), staff = /** @type {Route} */ (API_ROUTE_TEMPLATES.operationsTechnicianPacks) }, options = {}) {
  const boundary = async (request, route, action) => {
    const response = await withApiBoundary(request, route, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  return {
    ask: request => boundary(request, own, async () => {
      const body = strictObject(await readJson(request, INVALID), ['name', 'street', 'suburb', 'state', 'postcode', 'gift'], INVALID), gift = body.gift ?? 1;
      const account = request.headers.get('x-skycar-account');
      if (!on() || !account || !Number.isInteger(gift) || gift < 1 || gift > gifts) throw packFault('VALIDATION_FAILED');
      const { address, errors: fieldErrors } = checkAddress(body);
      if (!address) throw new ApiFault('VALIDATION_FAILED', 400, INVALID, { fieldErrors });
      await ask(account, address, gift);
      return apiResult({ saved: true });
    }),
    list: request => boundary(request, staff, async () => {
      const data = await list();
      let packs;
      try { packs = readPacks(data); } catch { throw packFault('UNAVAILABLE'); }
      return apiResult({ on: on(), packs });
    }),
    sent: request => boundary(request, staff, async () => {
      const body = strictObject(await readJson(request, INVALID), ['person_id', 'asked_at'], INVALID);
      if (typeof body.person_id !== 'string' || !UUID.test(body.person_id) || typeof body.asked_at !== 'string' || !Number.isFinite(Date.parse(body.asked_at))) throw packFault('NOT_FOUND');
      await sent(body.person_id, body.asked_at);
      return apiResult({ saved: true });
    }),
  };
}
