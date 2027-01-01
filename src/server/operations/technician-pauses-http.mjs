import { readPauseCommand, readPauses } from '../../domain/operations/technician-pause.mjs';
import { readJson } from '../auth/http.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const INVALID = 'Write why, in at least 3 letters.';
const errors = {
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'Only Skycar staff can pause a technician.'],
  VALIDATION_FAILED: [400, INVALID],
  NOT_FOUND: [404, 'This technician no longer works with Skycar. Refresh the page.'],
};

export function pauseFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code])
    : new ApiFault('PAUSES_UNAVAILABLE', 503, 'We’re not sure who is paused right now. Please check again.');
}

/** `list()` and `set(command)` return every technician for the signed-in staff member; `own()` returns `{ account, data }` for a technician. */
export function createPauseHandlers({ list, set, own }, options = {}) {
  const answer = async (request, route, action) => {
    const response = await withApiBoundary(request, route, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  const everyone = data => { try { return apiResult({ technicians: readPauses(data) }); } catch { throw pauseFault('UNAVAILABLE'); } };
  return {
    list: request => answer(request, API_ROUTE_TEMPLATES.operationsTechnicianPauses, async () => everyone(await list())),
    set: request => answer(request, API_ROUTE_TEMPLATES.operationsTechnicianPauses, async () => {
      const body = await readJson(request, INVALID);
      let command;
      try { command = readPauseCommand(body); } catch { throw pauseFault('VALIDATION_FAILED'); }
      return everyone(await set(command));
    }),
    own: request => answer(request, API_ROUTE_TEMPLATES.technicianPause, async () => {
      const { account, data } = await own();
      if (typeof data?.paused !== 'boolean') throw pauseFault('UNAVAILABLE');
      // Nothing but yes or no: never the reason.
      return apiResult({ paused: data.paused }, { headers: { 'X-Skycar-Account': account } });
    }),
  };
}
