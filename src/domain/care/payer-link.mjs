// Someone else is paying (docs/PAYER_LINKS.md): what the two pages may show. The database owns the rules.

/** Whether customers can send a payment link. `practice` works with Stripe's test keys only. `on` takes real payments and
 * needs emails on, because the customer is told by email when the other person has paid or hasn't.
 * @param {Record<string, string | undefined>} env */
export function payerLinksOn(env) {
  if (env.PAYER_LINKS === 'practice') return Boolean(env.STRIPE_SECRET_KEY?.startsWith('sk_test_'));
  return env.PAYER_LINKS === 'on' && env.NOTIFICATIONS_EMAIL === 'on' && Boolean(env.RESEND_API_KEY) && Boolean(env.SKYCAR_PUBLIC_URL);
}

export const PAYER_NAME_MAX = 40;
/** @param {unknown} value @returns {value is string} */
export const isPayerToken = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
/** "Dad" or "the other driver", on one line. Null when it can't be used. @param {unknown} value */
export function payerName(value) {
  const name = typeof value === 'string' ? value.replace(/[\s\p{C}]+/gu, ' ').trim() : '';
  return name.length >= 1 && name.length <= PAYER_NAME_MAX ? name : null;
}
/** Starts a sentence or heading. */
export const startName = name => name.charAt(0).toUpperCase() + name.slice(1);
/** The token sits after #, so it never reaches a server log. */
export const payerLink = (origin, token) => `${origin}/pay#${token}`;

const text = value => typeof value === 'string' && value.length > 0;
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

/**
 * The link as the customer sees it, or null when there is none. Staff get no token.
 * @param {any} value
 * @returns {{ name: string, token: string | null, expires_at: string, opened: boolean, status: 'waiting' | 'expired' | 'paid' } | null}
 */
export function readPayer(value) {
  if (!value || !text(value.name) || !(value.token === null || isPayerToken(value.token)) || !time(value.expires_at) || typeof value.opened !== 'boolean' || !['waiting', 'expired', 'paid'].includes(value.status)) return null;
  return { name: value.name, token: value.token, expires_at: value.expires_at, opened: value.opened, status: value.status };
}

/**
 * The booking as the person who pays sees it. Keeps only the fields named here. Throws on anything it can't read.
 * @param {any} value
 * @returns {{ status: 'ready', customer: string, service: string, vehicle: string, amount_cents: number, work: string, technician: string, starts_at: string, ends_at: string, expires_at: string }
 *  | { status: 'paid' | 'refunding' | 'refunded', customer: string, service: string, vehicle: string, amount_cents: number }
 *  | { status: 'closed' | 'expired', customer: string, service: string, vehicle: string }}
 */
export function readPayerView(value) {
  const bad = () => new Error('We couldn’t read this payment link. Please try again.');
  if (!value || !text(value.customer) || !['repair', 'cleaning'].includes(value.service) || !text(value.vehicle)) throw bad();
  const about = { customer: value.customer, service: value.service, vehicle: value.vehicle };
  if (value.status === 'closed' || value.status === 'expired') return { status: value.status, ...about };
  if (!Number.isSafeInteger(value.amount_cents) || value.amount_cents < 1) throw bad();
  if (['paid', 'refunding', 'refunded'].includes(value.status)) return { status: value.status, ...about, amount_cents: value.amount_cents };
  if (value.status !== 'ready' || !text(value.work) || !text(value.technician) || !time(value.starts_at) || !time(value.ends_at) || !time(value.expires_at)) throw bad();
  return { status: 'ready', ...about, amount_cents: value.amount_cents, work: value.work, technician: value.technician, starts_at: value.starts_at, ends_at: value.ends_at, expires_at: value.expires_at };
}
