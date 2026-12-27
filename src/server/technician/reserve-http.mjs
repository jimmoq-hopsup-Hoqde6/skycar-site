import { readReserve, readReserves } from '../../domain/technician/reserve.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVALID = 'Check the amount, the job and the note.';
const errors = {
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'This account can’t do that.'],
  NOT_FOUND: [404, 'This technician has no warranty reserve.'],
  VALIDATION_FAILED: [400, INVALID],
  RESERVE_TOO_SMALL: [409, 'That is more than what’s left in this reserve.'],
  RESERVE_STILL_NEEDED: [409, 'This reserve can’t go back yet: the technician still has jobs, a reported problem, or work under guarantee or warranty.'],
  IDEMPOTENCY_CONFLICT: [409, 'This was already saved with different details. Refresh and check the list.'],
};

export function reserveFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code])
    : new ApiFault('RESERVE_UNAVAILABLE', 503, 'Warranty reserves could not be loaded or saved. Please try again.');
}

/** `read()` and `agree(account)` are for the signed-in technician only; `list()` and `move(input)` for Skycar staff. */
export function createReserveHandlers({ on, read, agree, list, move }, options = {}) {
  const boundary = async (request, route, action) => {
    const response = await withApiBoundary(request, route, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  const checked = (reader, data) => { try { return reader(data); } catch { throw reserveFault('UNAVAILABLE'); } };
  const own = ({ account, data }) => apiResult({ on: on(), reserve: checked(readReserve, data) }, { headers: { 'X-Skycar-Account': account } });
  return {
    read: request => boundary(request, API_ROUTE_TEMPLATES.technicianReserve, async () => own(await read())),
    agree: request => boundary(request, API_ROUTE_TEMPLATES.technicianReserve, async () => {
      const body = strictObject(await readJson(request, INVALID), ['agree'], INVALID);
      const account = request.headers.get('x-skycar-account');
      if (!account || body.agree !== true || !on()) throw reserveFault('VALIDATION_FAILED');
      return own(await agree(account));
    }),
    list: request => boundary(request, API_ROUTE_TEMPLATES.operationsReserves, async () => apiResult({ on: on(), reserves: checked(readReserves, await list()) })),
    move: request => boundary(request, API_ROUTE_TEMPLATES.operationsReserves, async () => {
      const body = strictObject(await readJson(request, INVALID), ['id', 'expert_id', 'kind', 'amount_cents', 'journey_id', 'note'], INVALID);
      if (![body.id, body.expert_id].every(id => typeof id === 'string' && UUID.test(id)) || !['used', 'released'].includes(body.kind)
        || !Number.isSafeInteger(body.amount_cents) || body.amount_cents < 1 || body.amount_cents > 10000000 || typeof body.note !== 'string'
        || !(body.kind === 'used' ? typeof body.journey_id === 'string' && UUID.test(body.journey_id) : body.journey_id === null)) throw reserveFault('VALIDATION_FAILED');
      await move(body);
      return apiResult({ saved: true });
    }),
  };
}
