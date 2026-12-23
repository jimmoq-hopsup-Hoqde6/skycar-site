import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** Off unless GOOGLE_CALENDAR says otherwise. "practice" shows example times and contacts nobody; never in production.
 * @returns {'off'|'practice'|'on'} */
export function googleCalendarMode(env = process.env) {
  if (env.GOOGLE_CALENDAR === 'practice') return (env.SKYCAR_ENV ?? 'demo') === 'production' ? 'off' : 'practice';
  return env.GOOGLE_CALENDAR === 'on' && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && tokenKey(env) ? 'on' : 'off';
}

function tokenKey(env) {
  const key = Buffer.from(env.GOOGLE_TOKEN_KEY ?? '', 'base64');
  return key.length === 32 ? key : null;
}

// Tied to the technician's account, so a stored token is useless on anyone else's row.
export function sealToken(token, userId, env = process.env) {
  const key = tokenKey(env);
  if (!key) throw new Error('GOOGLE_TOKEN_KEY is missing or invalid');
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(userId));
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return `v1.${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url')}`;
}

export function openToken(sealed, userId, env = process.env) {
  const key = tokenKey(env), [version, value] = String(sealed).split('.');
  if (!key || version !== 'v1' || !value) throw new Error('The saved Google key could not be read');
  const bytes = Buffer.from(value, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12), { authTagLength: 16 });
  decipher.setAAD(Buffer.from(userId)); decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
}
