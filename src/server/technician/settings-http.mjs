import { ApiFault, API_ROUTE_TEMPLATES, apiResult, withApiBoundary } from '../http/api-boundary.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { PASSWORD_MIN_LENGTH } from '../auth/account-http.mjs';
import { DELETE_WORD, readSettings, readSettingsCommand, SettingsInputError } from '../../domain/technician/settings.mjs';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const INVALID = 'Check the details and try again.';
const DECISION = 'Choose approve, or decline with a reason of 10 to 500 characters.';
const errors = {
  UNAUTHENTICATED: [401, 'Sign in with your technician account.'],
  FORBIDDEN: [403, 'An active technician account is required.'],
  STAFF_ONLY: [403, 'Sign in with a Skycar staff account.'],
  VALIDATION_FAILED: [400, INVALID],
  INSURANCE_EXPIRED: [400, 'That insurance date has passed. Enter the date the current insurance runs out.'],
  TOO_MANY: [429, 'You’ve sent many changes today. Please try again tomorrow.'],
  CHANGE_GONE: [409, 'This change was replaced or already decided. Refresh to see the latest.'],
  WRONG_PASSWORD: [403, 'That isn’t your current password.'],
  TOO_MANY_TRIES: [429, 'Too many tries. Please wait a few minutes.'],
  WEAK_PASSWORD: [400, 'That password is too easy to guess. Try a longer or less common one.'],
  SAME_PASSWORD: [400, 'That’s already your password. Choose a new one.'],
  ACCOUNT_BUSY: [409, 'Your account can’t be deleted yet. Refresh to see what has to be finished first.'],
};
export function settingsFault(code) {
  return Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code]) : new ApiFault('PROFILE_UNAVAILABLE', 503, 'Your profile could not be loaded or saved. Please try again.');
}

/** `read`, `save`, `changePassword` and `close` work for the signed-in technician only, and refuse when `account` is someone else. */
export function createSettingsHandlers(dependencies, options = {}) {
  const boundary = async (request, route, action) => {
    const response = await withApiBoundary(request, route, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  const account = request => {
    const value = request.headers.get('x-skycar-account');
    if (!value || !UUID.test(value)) throw settingsFault('VALIDATION_FAILED');
    return value.toLowerCase();
  };
  const reply = result => {
    let data;
    try { data = readSettings(result.data); } catch { throw settingsFault('UNAVAILABLE'); }
    return apiResult(data, { headers: { 'X-Skycar-Account': result.account } });
  };
  const profile = API_ROUTE_TEMPLATES.technicianProfile, own = API_ROUTE_TEMPLATES.technicianAccount, staff = API_ROUTE_TEMPLATES.operationsTechnicianChanges;
  return {
    read: request => boundary(request, profile, async () => reply(await dependencies.read())),
    save: request => boundary(request, profile, async () => {
      const body = await readJson(request, INVALID);
      let command;
      try { command = readSettingsCommand(body); }
      catch (error) { throw new ApiFault('VALIDATION_FAILED', 400, error instanceof SettingsInputError ? error.message : INVALID, { fieldErrors: error instanceof SettingsInputError ? error.fieldErrors : {} }); }
      return reply(await dependencies.save(command, account(request)));
    }),
    account: request => boundary(request, own, async () => {
      const body = await readJson(request, INVALID);
      if (body?.action === 'password') {
        const { current, password } = strictObject(body, ['action', 'current', 'password'], INVALID);
        if (typeof current !== 'string' || !current || current.length > 1024 || typeof password !== 'string') throw settingsFault('VALIDATION_FAILED');
        if (password.length < PASSWORD_MIN_LENGTH) throw new ApiFault('WEAK_PASSWORD', 400, `Use at least ${PASSWORD_MIN_LENGTH} characters.`);
        if (Buffer.byteLength(password) > 72) throw new ApiFault('WEAK_PASSWORD', 400, 'Use a shorter password (72 characters at most).');
        if (password === current) throw settingsFault('SAME_PASSWORD');
        await dependencies.changePassword({ current, password }, account(request));
        return apiResult({ changed: true });
      }
      if (body?.action === 'delete') {
        const { current, confirm } = strictObject(body, ['action', 'current', 'confirm'], INVALID);
        if (typeof current !== 'string' || !current || current.length > 1024 || confirm !== DELETE_WORD) throw settingsFault('VALIDATION_FAILED');
        await dependencies.close({ current }, account(request));
        return apiResult({ deleted: true });
      }
      throw settingsFault('VALIDATION_FAILED');
    }),
    changes: request => boundary(request, staff, async () => apiResult({ changes: await dependencies.changes() })),
    decide: request => boundary(request, staff, async () => {
      const body = strictObject(await readJson(request, DECISION), ['id', 'decision', 'note', 'checked'], DECISION);
      const approving = body.decision === 'approved', note = typeof body.note === 'string' ? body.note.trim() : null;
      if (typeof body.id !== 'string' || !UUID.test(body.id) || !(approving || body.decision === 'declined')
        || (approving ? body.note !== undefined || body.checked !== true : !note || note.length < 10 || note.length > 500)) throw new ApiFault('VALIDATION_FAILED', 400, DECISION);
      return apiResult(await dependencies.decide({ id: body.id, decision: body.decision, note }));
    }),
  };
}
