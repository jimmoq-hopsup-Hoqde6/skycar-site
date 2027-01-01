import { readFixVisits } from './job-photos.mjs';
// What happens after a customer reports a problem with finished work (#183). Shared by the server and the three screens.
const instant = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}:\d{2}(?:[.]\d{1,6})?(?:[Zz]|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const note = value => typeof value === 'string' && value.trim().length >= 10 && value.trim().length <= 1000;

export const PROBLEM_ACTIONS = Object.freeze({
  technician: ['offer_time', 'finish_fix'],
  customer: ['accept_time', 'decline_time', 'withdraw_issue'],
  staff: ['open_support', 'settle_support'],
});
const fields = {
  offer_time: { starts_at: instant, ends_at: instant },
  finish_fix: { note },
  accept_time: { starts_at: instant },
  decline_time: { starts_at: instant },
  withdraw_issue: {},
  open_support: {},
  settle_support: { note },
};

/** @param {'technician' | 'customer' | 'staff'} role @returns {{ action: string, payload: Record<string, string> }} */
export function readProblemCommand(value, role) {
  if (!record(value) || Object.keys(value).some(key => !['action', 'payload'].includes(key)) || !PROBLEM_ACTIONS[role].includes(value.action)) throw new Error('Unsupported problem command');
  const checks = fields[value.action], payload = value.payload;
  if (!record(payload) || Object.keys(payload).length !== Object.keys(checks).length || Object.entries(checks).some(([key, check]) => !Object.hasOwn(payload, key) || !check(payload[key]))) throw new Error('Unsupported problem command');
  if (value.action === 'offer_time' && Date.parse(payload.ends_at) <= Date.parse(payload.starts_at)) throw new Error('Unsupported problem command');
  return value;
}

/**
 * `open` is the problem being dealt with, `last` what was done about the one before it. `confirmed_before`: the customer
 * had already confirmed the work, so the technician may have been paid. `visits`: photos from return visits.
 * @returns {{ open: null | { round: number, status: 'needs_time' | 'time_offered' | 'booked' | 'support', details: string, starts_at: string | null, ends_at: string | null },
 *   last: null | { outcome: 'fixed' | 'settled' | 'withdrawn' | 'refunded', note: string | null }, confirmed_before: boolean,
 *   visits: ReturnType<typeof readFixVisits> }}
 */
export function readProblemView(value) {
  const { open, last } = value ?? {};
  const openValid = open === null || (record(open) && Number.isInteger(open.round) && ['needs_time', 'time_offered', 'booked', 'support'].includes(open.status) && typeof open.details === 'string'
    && (instant(open.starts_at) ? instant(open.ends_at) : open.starts_at === null && !['time_offered', 'booked'].includes(open.status)));
  const lastValid = last === null || (record(last) && ['fixed', 'settled', 'withdrawn', 'refunded'].includes(last.outcome) && (last.note === null || typeof last.note === 'string'));
  if (!openValid || !lastValid) throw new Error('Unsupported problem response');
  return { open, last, confirmed_before: value.confirmed_before === true, visits: readFixVisits(value.visits) };
}
