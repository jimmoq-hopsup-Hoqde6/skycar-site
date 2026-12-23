// Extra work a technician finds on site (D-018). The customer approves it by paying for it, or says no.
import { MAX_TECHNICIAN_PRICE_CENTS } from './pricing.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const uuid = value => typeof value === 'string' && UUID.test(value);
const text = (min, max) => value => typeof value === 'string' && value.trim().length >= min && value.trim().length <= max;
const price = value => Number.isInteger(value) && value >= 1 && value <= MAX_TECHNICIAN_PRICE_CENTS;
const cents = value => Number.isInteger(value) && value >= 1;
const instant = value => value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));

// Every command names the extra work by `id`. The technician's app makes up the id, so a repeated send saves it once.
const commands = {
  technician: { send: { description: text(10, 1000), price_cents: price }, withdraw: {} },
  customer: { pay: {}, decline: {} },
  staff: { refund: { reason: text(10, 500) }, check_refund: {}, release_payout: {} },
};

/** @param {'technician' | 'customer' | 'staff'} role @returns {{ action: string, id: string, description: string, price_cents: number, reason: string }} */
export function readExtraWorkCommand(value, role) {
  const checks = record(value) && typeof value.action === 'string' && Object.hasOwn(commands[role], value.action) ? commands[role][value.action] : null;
  if (!checks || !uuid(value.id) || Object.keys(value).length !== Object.keys(checks).length + 2
    || Object.entries(checks).some(([key, check]) => !Object.hasOwn(value, key) || !check(value[key]))) throw new Error('Unsupported extra work command');
  return value;
}

const STATUSES = ['sent', 'approved', 'declined', 'withdrawn', 'closed'], PAYMENTS = ['none', 'held', 'refunding', 'refunded'];
const PAYOUTS = ['none', 'pending', 'sending', 'transferred'];

/** @typedef {{ id: string, description: string, total_price_cents: number, status: 'sent' | 'approved' | 'declined' | 'withdrawn' | 'closed',
 *   payment_status: 'none' | 'held' | 'refunding' | 'refunded', created_at: string, paid_at: string | null,
 *   technician_price_cents?: number, payout_status?: 'none' | 'pending' | 'sending' | 'transferred' }} ExtraWorkItem */

/** `enabled`: new extra work can be sent and paid for. @returns {{ enabled: boolean, items: ExtraWorkItem[] }} */
export function readExtraWorkView(value) {
  if (!record(value) || typeof value.enabled !== 'boolean' || !Array.isArray(value.items) || value.items.some(item => !record(item) || !uuid(item.id)
    || typeof item.description !== 'string' || !cents(item.total_price_cents) || !STATUSES.includes(item.status) || !PAYMENTS.includes(item.payment_status)
    || !instant(item.created_at) || !instant(item.paid_at) || (Object.hasOwn(item, 'technician_price_cents') && !cents(item.technician_price_cents))
    || (Object.hasOwn(item, 'payout_status') && !PAYOUTS.includes(item.payout_status)))) throw new Error('Unsupported extra work response');
  return value;
}
