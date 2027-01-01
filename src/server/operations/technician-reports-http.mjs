import { readReports } from '../../domain/care/technician-report.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const INVALID = 'Write what you did about it, in at least 3 letters.';
const errors = {
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'Only Skycar staff can see reports.'],
  VALIDATION_FAILED: [400, INVALID],
  NOT_FOUND: [404, 'This report can’t be found. Refresh the page.'],
};

export function reportsFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code])
    : new ApiFault('REPORTS_UNAVAILABLE', 503, 'Reports about technicians could not be checked. Please try again.');
}

/** `list()` and `close(id, note)` return every report for the signed-in staff member. */
export function createTechnicianReportHandlers({ list, close }, options = {}) {
  const answer = async (request, read) => {
    const response = await withApiBoundary(request, API_ROUTE_TEMPLATES.operationsTechnicianReports, async () => {
      const data = await read();
      try { return apiResult(readReports(data)); } catch { throw reportsFault('UNAVAILABLE'); }
    }, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  return {
    list: request => answer(request, list),
    close: request => answer(request, async () => {
      const body = strictObject(await readJson(request, INVALID), ['id', 'note'], INVALID);
      if (typeof body.id !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.id)
        || typeof body.note !== 'string' || body.note.trim().length < 3 || body.note.trim().length > 2000) throw reportsFault('VALIDATION_FAILED');
      return close(body.id, body.note.trim());
    }),
  };
}
