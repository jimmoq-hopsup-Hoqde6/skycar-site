// A technician's or applicant's own mobile number, and the numbers staff have to sort out (D-062, docs/TECHNICIAN_PHONES.md).
import { isCode, MOBILE_HINT, mobileNumber, readPhoneState } from '../../domain/technician/phone.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { codeFault, hashCode, readAnswer, rpcResult, sendCode } from '../auth/sign-in-code.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const INVALID = 'Check the details and try again.', DECISION = 'Choose approve, or decline with a reason of 10 to 500 characters.';
const staffErrors = {
  FORBIDDEN: [403, 'Sign in with a Skycar staff account.'],
  PHONE_CHANGED: [409, 'This changed in the meantime. The list now shows the latest.'],
  PHONE_IN_USE: [409, 'Another account has this number. Talk to both people first, then tick the box that takes it away from the other account.'],
};
const staffFault = code => Object.hasOwn(staffErrors, code) ? new ApiFault(code, ...staffErrors[code]) : codeFault(code);

/** `person` and `staff` return who is signed in. */
export function createPhoneHandlers({ person, staff, db, secret, mode, send }, options = {}) {
  const boundary = (request, route, action) => withApiBoundary(request, route, async () => apiResult(await action(), { headers: { Vary: 'Cookie' } }), options);
  const own = API_ROUTE_TEMPLATES.technicianPhone, all = API_ROUTE_TEMPLATES.operationsTechnicianPhones;
  const state = async actor => {
    const value = rpcResult(await db().rpc('care_technician_phone_state', { p_actor: actor })), now = mode();
    return readPhoneState({ mode: now, technician: value.technician, number: value.number, request: value.request,
      checked: ['code', 'staff'].includes(value.how) || (now === 'practice' && value.how === 'practice') });
  };
  return {
    read: request => boundary(request, own, async () => state(await person())),
    write: request => boundary(request, own, async () => {
      const body = strictObject(await readJson(request, INVALID), ['action', 'phone', 'code'], INVALID), actor = await person(), now = mode(), phone = mobileNumber(body.phone);
      if (!phone) throw new ApiFault('VALIDATION_FAILED', 400, MOBILE_HINT);
      if (body.action === 'send' && now !== 'off' && body.code === undefined) return { sent: true, practice_code: await sendCode({ db: db(), secret: secret(), actor, phone, mode: now, send }) };
      if (body.action === 'confirm' && now !== 'off') {
        const code = typeof body.code === 'string' ? body.code.replace(/\s/g, '') : '';
        if (!isCode(code)) throw new ApiFault('VALIDATION_FAILED', 400, 'Enter the 6 numbers from the text.');
        readAnswer(rpcResult(await db().rpc('care_phone_code_confirm', { p_actor: actor, p_phone: phone, p_hash: hashCode(secret(), actor, phone, code), p_practice: now === 'practice' })));
        return state(actor);
      }
      // Without codes, staff check a technician's new number by calling it.
      if (body.action === 'ask' && now === 'off' && body.code === undefined) { rpcResult(await db().rpc('care_technician_phone_ask', { p_actor: actor, p_phone: phone })); return state(actor); }
      throw new ApiFault('VALIDATION_FAILED', 400, INVALID);
    }),
    queue: request => boundary(request, all, async () => rpcResult(await db().rpc('care_phone_queue', { p_actor: await staff() }), staffFault)),
    decide: request => boundary(request, all, async () => {
      const body = strictObject(await readJson(request, DECISION), ['user_id', 'phone', 'decision', 'checked', 'move', 'note'], DECISION);
      const approving = body.decision === 'approved', note = typeof body.note === 'string' ? body.note.trim() : null;
      if (typeof body.user_id !== 'string' || !UUID.test(body.user_id) || mobileNumber(body.phone) !== body.phone || !(approving || body.decision === 'declined') || ![undefined, true, false].includes(body.move)
        || (approving ? body.note !== undefined || body.checked !== true : !note || note.length < 10 || note.length > 500)) throw new ApiFault('VALIDATION_FAILED', 400, DECISION);
      return rpcResult(await db().rpc('care_phone_decide', { p_actor: await staff(), p_user: body.user_id, p_phone: body.phone, p_decision: body.decision, p_move: body.move === true, p_note: note }), staffFault);
    }),
  };
}
