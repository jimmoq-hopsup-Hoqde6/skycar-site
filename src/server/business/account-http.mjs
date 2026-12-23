import { ApplicationInputError } from '../../domain/technician/application.mjs';
import { readBusinessAccount } from '../../domain/business/account.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVALID = 'Check the business details.';
const errors = {
  BUSINESS_CLOSED: [403, 'Business accounts aren’t open yet.'],
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'This account can’t do that.'],
  NOT_FOUND: [404, 'This business is no longer available.'],
  VALIDATION_FAILED: [400, INVALID],
  ALREADY_APPROVED: [409, 'This business is already approved. Contact Skycar to change your details.'],
  NOT_CUSTOMER: [409, 'This is no longer a customer account, so it can’t be approved. You can decline it.'],
  ACCOUNT_CHANGED: [409, 'These details have changed. Refresh and read them again before deciding.'],
};

export function businessFault(code) {
  const known = errors[code];
  return known ? new ApiFault(code, ...known)
    : new ApiFault('BUSINESS_UNAVAILABLE', 503, 'Business accounts could not be loaded. Please try again.');
}

export function createBusinessHandlers(dependencies, options = {}) {
  const boundary = async (request, route, action) => {
    const response = await withApiBoundary(request, route, async () => {
      if (!dependencies.enabled()) throw businessFault('BUSINESS_CLOSED');
      return action();
    }, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  return {
    read: request => boundary(request, API_ROUTE_TEMPLATES.businessAccount, async () => apiResult(await dependencies.read())),
    submit: request => boundary(request, API_ROUTE_TEMPLATES.businessAccount, async () => {
      const body = await readJson(request, INVALID);
      let account;
      try { account = readBusinessAccount(body); }
      catch (error) {
        if (!(error instanceof ApplicationInputError)) throw error;
        throw new ApiFault('VALIDATION_FAILED', 400, error.message, { fieldErrors: error.fieldErrors });
      }
      return apiResult(await dependencies.submit(account));
    }),
    list: request => boundary(request, API_ROUTE_TEMPLATES.operationsBusinessAccounts, async () => apiResult({ businesses: await dependencies.list() })),
    decide: request => boundary(request, API_ROUTE_TEMPLATES.operationsBusinessAccounts, async () => {
      const body = strictObject(await readJson(request, INVALID), ['id', 'revision', 'decision', 'note', 'details_verified'], INVALID);
      const note = typeof body.note === 'string' ? body.note.trim() : null;
      const approving = body.decision === 'approved';
      if (typeof body.id !== 'string' || !UUID.test(body.id) || !Number.isInteger(body.revision) || body.revision < 1
        || !(approving || body.decision === 'declined')) throw businessFault('VALIDATION_FAILED');
      if (approving && (body.details_verified !== true || body.note !== undefined)) {
        throw new ApiFault('VALIDATION_FAILED', 400, 'Confirm you checked the ABN and spoke to the business before approving.');
      }
      if (!approving && (!note || note.length < 10 || note.length > 500)) {
        throw new ApiFault('VALIDATION_FAILED', 400, 'Give the business a reason of 10 to 500 characters.');
      }
      return apiResult(await dependencies.decide({ id: body.id, revision: body.revision, decision: body.decision, note }));
    }),
  };
}
