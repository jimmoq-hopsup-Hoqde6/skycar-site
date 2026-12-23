import { PERIODS, readDashboard } from '../../domain/operations/dashboard.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const errors = {
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'Only Skycar staff can open the dashboard.'],
  VALIDATION_FAILED: [400, 'Choose one of the time periods shown.'],
};

export function dashboardFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code])
    : new ApiFault('DASHBOARD_UNAVAILABLE', 503, 'The dashboard could not be loaded. Please try again.');
}

/** `read(period)` returns the figures for the signed-in staff member; `practice()` is false only when real cards are charged. */
export function createDashboardHandler({ read, practice }, options = {}) {
  return async request => {
    const response = await withApiBoundary(request, API_ROUTE_TEMPLATES.operationsDashboard, async () => {
      const period = new URL(request.url).searchParams.get('period') ?? 'month';
      if (!PERIODS.includes(period)) throw dashboardFault('VALIDATION_FAILED');
      const data = await read(period);
      try { return apiResult(readDashboard({ ...data, practice: practice() })); }
      catch { throw dashboardFault('UNAVAILABLE'); }
    }, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
}
