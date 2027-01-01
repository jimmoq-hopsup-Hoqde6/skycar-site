import { isTrustedWriteOrigin } from '../http/request-origin.mjs';
import { ApiFault, API_ROUTE_TEMPLATES, apiResult, withApiBoundary } from '../http/api-boundary.mjs';
import { readJobTypes, readJobTypesCommand } from '../../domain/care/job-types.mjs';

const MAX_BODY = 1024;

export function jobTypesFault(code) {
  const errors = {
    UNAUTHENTICATED: [401, 'Sign in with your linked technician account.'],
    FORBIDDEN: [403, 'An active linked technician account is required.'],
    VALIDATION_FAILED: [400, 'Choose at least one kind of job you can do.'],
    CSRF_FAILED: [403, 'Save your jobs from Skycar.'],
  };
  const [status, message] = errors[code] || [503, 'Your job types could not be loaded or saved. Please try again.'];
  return new ApiFault(Object.hasOwn(errors, code) ? code : 'TECHNICIAN_UNAVAILABLE', status, message);
}

/** `read()` and `save(types, account)` return `{ account, data }` for the signed-in technician only. */
export function createJobTypesHandlers(dependencies, options = {}) {
  const boundary = async (request, action) => {
    const response = await withApiBoundary(request, API_ROUTE_TEMPLATES.technicianJobTypes, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  const reply = result => {
    let data;
    try { data = readJobTypes(result.data); } catch { throw jobTypesFault('UNAVAILABLE'); }
    return apiResult(data, { headers: { 'X-Skycar-Account': result.account } });
  };
  return {
    read: request => boundary(request, async () => reply(await dependencies.read())),
    save: request => boundary(request, async () => {
      if (!isTrustedWriteOrigin(request, options.origin)) throw jobTypesFault('CSRF_FAILED');
      const account = request.headers.get('x-skycar-account');
      if (!account || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' ||
        Number(request.headers.get('content-length') ?? 0) > MAX_BODY) throw jobTypesFault('VALIDATION_FAILED');
      let types;
      try {
        const body = await request.text();
        if (body.length > MAX_BODY) throw new Error();
        types = readJobTypesCommand(JSON.parse(body));
      } catch { throw jobTypesFault('VALIDATION_FAILED'); }
      return reply(await dependencies.save(types, account));
    }),
  };
}
