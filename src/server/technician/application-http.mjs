import { ApplicationInputError, readTechnicianApplication } from '../../domain/technician/application.mjs';
import { TECHNICIAN_RULES } from '../../domain/technician/rules.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVALID = 'Check the application details.';
const errors = {
  ACCOUNTS_CLOSED: [403, 'Technician applications aren’t open yet.'],
  CONTRACTORS_CLOSED: [403, 'Contractor applications aren’t open yet.'],
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'This account can’t do that.'],
  NOT_FOUND: [404, 'This application is no longer available.'],
  VALIDATION_FAILED: [400, INVALID],
  INSURANCE_EXPIRED: [409, 'The insurance on this application has expired.'],
  PHOTO_REQUIRED: [409, 'Add a clear photo of yourself before sending your application.'],
  ALREADY_APPROVED: [409, 'This application is already approved. Contact Skycar to change your details.'],
  ACCOUNT_HAS_BOOKINGS: [409, 'This account has customer bookings. Technician accounts must be separate, so apply with a different email.'],
  APPLICATION_CHANGED: [409, 'This application has changed. Refresh and read it again before deciding.'],
  LINK_CONFLICT: [409, 'This account is already linked to a technician.'],
};

// A list or plain text is refused by the application reader, as before.
const strictBody = body => body && typeof body === 'object' && !Array.isArray(body) ? body : { '': body };

export function applicationFault(code) {
  const known = errors[code];
  return known ? new ApiFault(code, ...known)
    : new ApiFault('APPLICATIONS_UNAVAILABLE', 503, 'Applications could not be loaded. Please try again.');
}

export function createApplicationHandlers(dependencies, options = {}) {
  const boundary = async (request, route, action) => {
    const response = await withApiBoundary(request, route, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  return {
    read: request => boundary(request, API_ROUTE_TEMPLATES.technicianApplication, async () => apiResult(await dependencies.read())),
    submit: request => boundary(request, API_ROUTE_TEMPLATES.technicianApplication, async () => {
      const { rules_version: agreed, ...body } = strictBody(await readJson(request, INVALID));
      let application;
      try { application = readTechnicianApplication(body); }
      catch (error) {
        if (!(error instanceof ApplicationInputError)) throw error;
        throw new ApiFault('VALIDATION_FAILED', 400, error.message, { fieldErrors: error.fieldErrors });
      }
      // Nobody applies without agreeing to the rules as they are now.
      if (agreed !== TECHNICIAN_RULES.version) throw new ApiFault('VALIDATION_FAILED', 400, 'Refresh this page, read Skycar’s rules and tick the box to agree.', { fieldErrors: { rules: 'Agree to Skycar’s rules.' } });
      return apiResult(await dependencies.submit(application));
    }),
    list: request => boundary(request, API_ROUTE_TEMPLATES.operationsTechnicianApplications, async () => apiResult({ applications: await dependencies.list() })),
    decide: request => boundary(request, API_ROUTE_TEMPLATES.operationsTechnicianApplications, async () => {
      const body = strictObject(await readJson(request, INVALID), ['id', 'revision', 'decision', 'note', 'details_verified'], INVALID);
      const note = typeof body.note === 'string' ? body.note.trim() : null;
      const approving = body.decision === 'approved';
      if (typeof body.id !== 'string' || !UUID.test(body.id) || !Number.isInteger(body.revision) || body.revision < 1
        || !(approving || body.decision === 'declined')) throw applicationFault('VALIDATION_FAILED');
      if (approving && (body.details_verified !== true || body.note !== undefined)) {
        throw new ApiFault('VALIDATION_FAILED', 400, 'Confirm you checked their photo, ID, ABN and insurance before approving.');
      }
      if (!approving && (!note || note.length < 10 || note.length > 500)) {
        throw new ApiFault('VALIDATION_FAILED', 400, 'Give the applicant a reason of 10 to 500 characters.');
      }
      return apiResult(await dependencies.decide({ id: body.id, revision: body.revision, decision: body.decision, note }));
    }),
  };
}
