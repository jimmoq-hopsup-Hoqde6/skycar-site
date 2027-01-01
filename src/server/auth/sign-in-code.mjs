// The code technicians get by text: proves their number, and is the second step of their sign-in (D-062, docs/TECHNICIAN_PHONES.md).
import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { mobileNumber } from '../../domain/technician/phone.mjs';
import { ApiFault } from '../http/api-boundary.mjs';
import { createTextSender } from '../notifications/text-sender.mjs';

export const LIMITS = { perPerson: 5, perPhone: 5, total: 300 };

/** Off unless TECHNICIAN_PHONE_CHECK says otherwise. "practice" shows the code on the page and texts nobody; never in production. "on" stays on
 * when the text service isn't set up, so a missing key can't quietly switch the second step off. @returns {'off' | 'practice' | 'on'} */
export function technicianPhoneMode(env = process.env) {
  if (env.TECHNICIAN_PHONE_CHECK === 'practice') return (env.SKYCAR_ENV ?? 'demo') === 'production' ? 'off' : 'practice';
  return env.TECHNICIAN_PHONE_CHECK === 'on' ? 'on' : 'off';
}

const errors = {
  FORBIDDEN: [403, 'This account can’t do that.'],
  VALIDATION_FAILED: [400, 'Check the mobile number.'],
  TOO_SOON: [429, 'We’ve just sent a code. Wait a minute before asking for another.'],
  TOO_MANY: [429, 'That’s enough codes for today. Please try again tomorrow, or contact Skycar.'],
  NOT_SENT: [503, 'We couldn’t send the text just now. Please try again in a minute.'],
  CODE_WRONG: [400, 'That code isn’t right. Check the text and try again.'],
  CODE_EXPIRED: [400, 'That code has run out. Ask for a new one.'],
};
export const codeFault = code => Object.hasOwn(errors, code) ? new ApiFault(code, ...errors[code])
  : new ApiFault('PHONE_UNAVAILABLE', 503, 'We couldn’t check your mobile number just now. Please try again.');
export function rpcResult({ data, error }, fault = codeFault) {
  if (error) throw fault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return data;
}

/** Keyed, and tied to the person and number, so the stored value is useless anywhere else. */
export const hashCode = (secret, actor, phone, code) => createHmac('sha256', secret).update(`phone-code:${actor}:${phone}:${code}`).digest('hex');

/** Counts the code first, then texts it. Returns the code only in practice. */
export async function sendCode({ db, secret, actor, phone, mode, send }) {
  const number = mobileNumber(phone);
  if (!number) throw codeFault('VALIDATION_FAILED');
  const code = String(randomInt(1000000)).padStart(6, '0');
  const id = rpcResult(await db.rpc('care_phone_code_start', { p_actor: actor, p_phone: number, p_hash: hashCode(secret, actor, number, code),
    p_per_person: LIMITS.perPerson, p_per_phone: LIMITS.perPhone, p_total: LIMITS.total }));
  if (mode === 'practice') return code;
  const sent = await send({ to: number, text: `${code} is your Skycar code. It works for 10 minutes. Never share it: Skycar will never ask you for it.`, key: id });
  if (sent !== 'sent') { console.error(JSON.stringify({ event: 'phone_code_not_sent', reason: sent })); throw codeFault('NOT_SENT'); }
  return null;
}
export const textSender = (env = process.env) => message => createTextSender({ username: env.MOBILE_MESSAGE_USERNAME, password: env.MOBILE_MESSAGE_PASSWORD, sender: env.SMS_SENDER })(message);

/** 'checked' or 'taken'; a wrong or old code is a fault. */
export function readAnswer(answer) {
  if (answer === 'wrong') throw codeFault('CODE_WRONG');
  if (answer === 'expired') throw codeFault('CODE_EXPIRED');
  if (answer !== 'checked' && answer !== 'taken') throw codeFault('UNAVAILABLE');
  return answer;
}

// ---- The second step of signing in ----
export const DEVICE_COOKIE = 'skycar-known-phone', DEVICE_DAYS = 180;
export const newDevice = () => randomBytes(32).toString('base64url');
export const hashDevice = device => createHash('sha256').update(device).digest('hex');

/** The claims inside a token that Supabase has just verified. */
export function claimsOf(token) {
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); } catch { return {}; }
}
export async function codeMissing({ db, mode, actor, session }) {
  if (mode === 'off') return false;
  const { data, error } = await db.rpc('care_sign_in_needed', { p_actor: actor, p_session: session ?? null, p_practice: mode === 'practice' });
  if (error) throw codeFault('UNAVAILABLE');
  return data !== false;
}

/**
 * Every page and route asks Supabase who is signed in. This makes that answer "nobody" until the code is in, so no route can forget to check.
 * @template T @param {T} client @param {{ mode: () => string, db: () => any }} options @returns {T}
 */
export function requireSignInCode(client, { mode, db }) {
  const current = mode();
  if (current === 'off') return client;
  const auth = /** @type {any} */ (client).auth, checks = new Map();
  const missing = (actor, session) => {
    const key = `${actor}:${session}`;
    if (!checks.has(key)) checks.set(key, codeMissing({ db: db(), mode: current, actor, session }).catch(error => { checks.delete(key); throw error; }));
    return checks.get(key);
  };
  const refused = data => ({ data, error: Object.assign(new Error('The code from the text is missing.'), { __isAuthError: true, name: 'AuthApiError', status: 401, code: 'sign_in_code_missing' }) });
  const getUser = auth.getUser.bind(auth), getClaims = auth.getClaims.bind(auth);
  auth.getUser = async (...args) => {
    const answer = await getUser(...args);
    if (answer.error || !answer.data?.user) return answer;
    // Supabase has just accepted this very token, so its session number can be trusted.
    const token = args[0] ?? (await auth.getSession()).data?.session?.access_token ?? '';
    return await missing(answer.data.user.id, claimsOf(token).session_id) ? refused({ user: null }) : answer;
  };
  auth.getClaims = async (...args) => {
    const answer = await getClaims(...args), claims = answer.data?.claims;
    if (answer.error || !claims?.sub) return answer;
    return await missing(claims.sub, claims.session_id) ? refused(null) : answer;
  };
  return client;
}
