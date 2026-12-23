// Gift voucher rules shared by the server, the pages and the tests (docs/GIFT_VOUCHERS.md).
export const VOUCHER_PRESETS = Object.freeze([5000, 10000, 25000, 50000]);
export const VOUCHER_MIN_CENTS = 2000;
export const VOUCHER_MAX_CENTS = 100000;
export const VOUCHER_YEARS = 3;
export const VOUCHER_MESSAGE_MAX = 300;

// No 0/O, 1/I/L or U, so a code can be read out or copied from paper. 30^12 codes can't be guessed.
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 12;
const CODE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const TOKEN = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATUSES = ['paid', 'refunding', 'refunded'];

/** A typed code without spaces, dashes or the SKY prefix, or null. */
export function normalizeCode(value) {
  if (typeof value !== 'string' || value.length > 60) return null;
  const code = value.toUpperCase().replace(/[\s\u2010-\u2015-]/g, '');
  const bare = code.length === CODE_LENGTH + 3 && code.startsWith('SKY') ? code.slice(3) : code;
  return CODE.test(bare) ? bare : null;
}

/** How a code is shown: SKY-XXXX-XXXX-XXXX. */
export function displayCode(code) {
  return `SKY-${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
}

export function isVoucherToken(value) { return typeof value === 'string' && TOKEN.test(value); }

/** "$50" or "$49.50". */
export function voucherMoney(cents) {
  return new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD', minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(cents / 100);
}

/** The last day a voucher works. `expiresAt` is the instant it stops: midnight after that day in Adelaide. */
export function lastDay(expiresAt) {
  return new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(new Date(expiresAt).getTime() - 1));
}

const oneLine = value => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const emailOf = value => { const email = oneLine(value).toLowerCase(); return email.length <= 254 && EMAIL.test(email) ? email : null; };

/**
 * Checks an order. Returns { order } or { fieldErrors }.
 * A recipient email is only accepted while Skycar can send emails.
 * @param {unknown} value
 * @param {{ emailOn: boolean }} options
 */
export function readVoucherOrder(value, { emailOn }) {
  const input = /** @type {Record<string, unknown>} */ (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
  /** @type {Record<string, string>} */
  const fieldErrors = {};
  const amount = input.amount_cents;
  if (!Number.isSafeInteger(amount) || Number(amount) < VOUCHER_MIN_CENTS || Number(amount) > VOUCHER_MAX_CENTS || Number(amount) % 100) {
    fieldErrors.amount = `Choose a whole dollar amount from ${voucherMoney(VOUCHER_MIN_CENTS)} to ${voucherMoney(VOUCHER_MAX_CENTS)}.`;
  }
  const recipientName = oneLine(input.recipient_name), buyerName = oneLine(input.buyer_name);
  if (!recipientName || recipientName.length > 60) fieldErrors.recipientName = 'Enter who the voucher is for.';
  if (!buyerName || buyerName.length > 60) fieldErrors.buyerName = 'Enter your name.';
  const buyerEmail = emailOf(input.buyer_email);
  if (!buyerEmail) fieldErrors.buyerEmail = 'Enter a valid email address.';
  const wantsEmail = oneLine(input.recipient_email) !== '';
  const recipientEmail = wantsEmail ? emailOf(input.recipient_email) : null;
  if (wantsEmail && !emailOn) fieldErrors.recipientEmail = 'Skycar can’t email vouchers yet. Leave this out and send it yourself.';
  else if (wantsEmail && !recipientEmail) fieldErrors.recipientEmail = 'Enter a valid email address.';
  const message = typeof input.message === 'string' ? input.message.replace(/\r\n?/g, '\n').replace(/[^\P{C}\n]/gu, '').trim() : '';
  if (message.length > VOUCHER_MESSAGE_MAX) fieldErrors.message = `Keep your message to ${VOUCHER_MESSAGE_MAX} characters.`;
  // Skycar emails these words to someone who didn't ask for them, so they can't carry links.
  const hasLink = text => /(https?:|www\.|\b[a-z0-9-]+\.(com|net|org|au|io|co|info|link|xyz)\b)/i.test(text);
  if (hasLink(message)) fieldErrors.message = 'Leave web addresses out of your message.';
  if (hasLink(recipientName)) fieldErrors.recipientName = 'Enter a name, not a web address.';
  if (hasLink(buyerName)) fieldErrors.buyerName = 'Enter a name, not a web address.';
  if (Object.keys(fieldErrors).length) return { fieldErrors };
  return { order: { amount_cents: Number(amount), recipient_name: recipientName, buyer_name: buyerName, buyer_email: String(buyerEmail), recipient_email: recipientEmail, message: message || null } };
}

const invalid = () => { throw new Error('INVALID_VOUCHER'); };
const cents = value => (Number.isSafeInteger(value) && value >= 0 ? value : invalid());
const text = value => (typeof value === 'string' ? value : invalid());
const optional = value => (value === null || value === undefined ? null : text(value));
const instant = value => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : invalid());

/** The voucher its holder sees. Throws on anything unreadable. */
export function readVoucher(value) {
  if (!value || typeof value !== 'object' || !STATUSES.includes(value.status)) invalid();
  return {
    status: /** @type {'paid'|'refunding'|'refunded'} */ (value.status), code: CODE.test(value.code) ? text(value.code) : invalid(), amount_cents: cents(value.amount_cents),
    balance_cents: cents(value.balance_cents), expires_at: instant(value.expires_at), recipient_name: text(value.recipient_name),
    buyer_name: text(value.buyer_name), message: optional(value.message),
  };
}

/** The staff list. */
export function readStaffVouchers(value) {
  if (!Array.isArray(value)) invalid();
  return value.map(item => ({
    ...readVoucher(item), id: UUID.test(item.id) ? text(item.id) : invalid(), view_token: isVoucherToken(item.view_token) ? text(item.view_token) : invalid(),
    buyer_email: text(item.buyer_email), recipient_email: optional(item.recipient_email), paid_at: instant(item.paid_at), refundable: item.refundable === true,
    emails: optional(item.emails),
  }));
}

/** What a voucher can do now. */
export function voucherState(voucher, now = Date.now()) {
  if (voucher.status !== 'paid') return 'refunded';
  if (Date.parse(voucher.expires_at) <= now) return 'expired';
  return voucher.balance_cents > 0 ? 'ready' : 'used';
}
