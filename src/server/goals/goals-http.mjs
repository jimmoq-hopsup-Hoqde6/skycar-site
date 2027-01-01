import { readGoalFacts } from '../../domain/goals/goals.mjs';
import { giftFor, readPack } from '../../domain/goals/pack.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const errors = {
  UNAUTHENTICATED: [401, 'Sign in to see your goals.'],
  FORBIDDEN: [403, 'These goals belong to another kind of account.'],
};

export function goalsFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code])
    : new ApiFault('GOALS_UNAVAILABLE', 503, 'Your goals could not be loaded. Please try again.');
}

/** `read(side)` returns `{ account, data, pack }` for the signed-in person. `pack` is the gift or reward, only there while it is switched on. */
export function createGoalsHandlers(read, options = {}) {
  const handler = (side, route) => async request => {
    const response = await withApiBoundary(request, route, async () => {
      const { account, data, pack: saved } = await read(side);
      let facts, pack;
      try {
        pack = saved && giftFor(readPack(saved));
        facts = readGoalFacts(side, data);
      } catch { throw goalsFault('UNAVAILABLE'); }
      return apiResult(pack ? { ...facts, pack } : facts, { headers: { 'X-Skycar-Account': account } });
    }, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  return { customer: handler('customer', API_ROUTE_TEMPLATES.garageGoals), technician: handler('technician', API_ROUTE_TEMPLATES.technicianGoals) };
}
