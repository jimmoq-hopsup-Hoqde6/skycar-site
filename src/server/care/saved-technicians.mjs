// The private cookie that lets a customer without an account keep technicians in this browser. The database only
// ever sees its hash. The path leaves it off everything except the Care API.
import { createHash, randomBytes } from 'node:crypto';
const NAME = 'skycar_technicians';
const hash = value => createHash('sha256').update(`skycar:saved-technicians:v1:${value}`).digest('hex');

/** @param {string | null | undefined} header @returns {string | null} */
export function readDevice(header) {
  const part = (header || '').split(';').map(item => item.trim()).find(item => item.startsWith(`${NAME}=`));
  const value = part?.slice(NAME.length + 1);
  return value && /^[0-9a-f]{64}$/.test(value) ? hash(value) : null;
}

export function newDevice(secure = true) {
  const value = randomBytes(32).toString('hex');
  return { device: hash(value), cookie: `${NAME}=${value}; Path=/api/v1/care; HttpOnly; SameSite=Lax; Max-Age=34560000${secure ? '; Secure' : ''}` };
}
