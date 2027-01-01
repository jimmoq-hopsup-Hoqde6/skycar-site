// The second step of a technician's sign-in: a code we text to the number Skycar has (docs/TECHNICIAN_PHONES.md).
import { isCode, MOBILE_HINT, mobileNumber } from '../../domain/technician/phone.mjs';
import { API_ROUTE_TEMPLATES, ApiFault, apiResult, withApiBoundary } from '../http/api-boundary.mjs';
import { passwordPath } from './account-http.mjs';
import { readJson, safeReturnPath, strictObject } from './http.mjs';
import { claimsOf, codeFault, codeMissing, hashCode, hashDevice, newDevice, readAnswer, rpcResult, sendCode } from './sign-in-code.mjs';

const INVALID = 'Check the code.', HOME = '/technician/jobs';
const hidden = number => `04•• ••• ${number.slice(-3)}`;

/** `device` reads and keeps the secret that says "this phone was remembered". */
export function createTextCodeHandlers({ connect, db, secret, mode, send, device }, options = {}) {
  const boundary = (request, action) => withApiBoundary(request, API_ROUTE_TEMPLATES.authTextCode, async () => apiResult(await action(), { headers: { Vary: 'Cookie' } }), options);
  async function signedIn() {
    const client = await connect(), { data, error } = await client.auth.getUser();
    if (error?.status >= 500) throw codeFault('UNAVAILABLE');
    const claims = error ? null : (await client.auth.getClaims()).data?.claims;
    if (!data?.user || claims?.sub !== data.user.id || !claims.session_id) throw new ApiFault('UNAUTHENTICATED', 401, 'Sign in to continue.');
    const access = { db: db(), actor: data.user.id, session: claims.session_id, mode: mode() };
    return { ...access, missing: await codeMissing(access) };
  }
  const mine = async access => {
    const state = rpcResult(await access.db.rpc('care_technician_phone_state', { p_actor: access.actor }));
    if (!state?.number) throw codeFault('FORBIDDEN');
    return state;
  };
  const shown = ({ number, request }, access) => ({ step: 'code', phone: hidden(number), practice: access.mode === 'practice', request: request && { status: request.status, note: request.note } });
  return {
    state: request => boundary(request, async () => {
      const access = await signedIn();
      return access.missing ? shown(await mine(access), access) : { step: 'done' };
    }),
    /** {action:'send'} texts a code. {action:'new-number', phone} asks staff to change the number, for someone who no longer has the old one. */
    start: request => boundary(request, async () => {
      const body = strictObject(await readJson(request, INVALID), ['action', 'phone'], INVALID), access = await signedIn();
      if (!access.missing) return { step: 'done' };
      const { number } = await mine(access);
      if (body.action === 'send' && body.phone === undefined) return { sent: true, practice_code: await sendCode({ ...access, secret: secret(), phone: number, send }) };
      if (body.action !== 'new-number') throw new ApiFault('VALIDATION_FAILED', 400, INVALID);
      if (!mobileNumber(body.phone)) throw new ApiFault('VALIDATION_FAILED', 400, MOBILE_HINT);
      rpcResult(await access.db.rpc('care_technician_phone_ask', { p_actor: access.actor, p_phone: body.phone }));
      return shown(await mine(access), access);
    }),
    check: request => boundary(request, async () => {
      const body = strictObject(await readJson(request, INVALID), ['code', 'remember', 'flow', 'next'], INVALID), next = safeReturnPath(body.next, null);
      const code = typeof body.code === 'string' ? body.code.replace(/\s/g, '') : '';
      if (!isCode(code)) throw new ApiFault('VALIDATION_FAILED', 400, 'Enter the 6 numbers from the text.');
      if (typeof body.remember !== 'boolean' || ![undefined, 'signup', 'recovery'].includes(body.flow)) throw new ApiFault('VALIDATION_FAILED', 400, INVALID);
      const access = await signedIn();
      if (access.missing) {
        const { number } = await mine(access), known = body.remember ? newDevice() : null;
        readAnswer(rpcResult(await access.db.rpc('care_sign_in_confirm', { p_actor: access.actor, p_session: access.session, p_hash: hashCode(secret(), access.actor, number, code), p_practice: access.mode === 'practice', p_device: known && hashDevice(known) })));
        if (known) await device.keep(known);
      }
      return { redirectTo: body.flow ? passwordPath(body.flow, next) : next ?? HOME };
    }),
  };
}

/** For the sign-in itself. `needed` takes Supabase's answer to the password or emailed link. A phone that was remembered needs no code. */
export function createTextCodeStep({ db, mode, device }) {
  const missing = (actor, session) => codeMissing({ db: db(), mode: mode(), actor, session });
  const needed = async data => {
    const actor = data?.user?.id ?? data?.session?.user?.id, session = claimsOf(data?.session?.access_token ?? '').session_id;
    if (mode() === 'off' || !actor || !await missing(actor, session)) return false;
    const known = await device.read();
    return !known || rpcResult(await db().rpc('care_sign_in_remembered', { p_actor: actor, p_session: session ?? null, p_device: hashDevice(known), p_practice: mode() === 'practice' })) !== true;
  };
  return { needed, missing: claims => mode() === 'off' ? false : missing(claims?.sub, claims?.session_id) };
}
