// What a technician is paid, job by job (docs/TECHNICIAN_PAY.md). Shared by the server, the Jobs page and the Pay page.
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Adelaide' });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => plain(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const words = (value, max) => value === null || (typeof value === 'string' && value.length > 0 && value.length <= max);

/** `paid`: 'waiting' until the customer has paid, 'held' while Skycar keeps the money, 'sent' once it has left for the technician.
 * @typedef {{ id: string, kind: 'booked' | 'started' | 'done', vehicle: string | null, place: string | null, starts_at: string, pay_cents: number, paid: 'waiting' | 'held' | 'sent' }} PaidJob */
/** @typedef {{ gst: boolean | null, ready: boolean, reserve_percent: number | null, jobs: PaidJob[] }} TechnicianPay */

/** @param {any} value @returns {TechnicianPay} */
export function readTechnicianPay(value) {
  if (!exact(value, ['gst', 'ready', 'reserve_percent', 'jobs']) || ![true, false, null].includes(value.gst) || typeof value.ready !== 'boolean'
    || !(value.reserve_percent === null || (Number.isSafeInteger(value.reserve_percent) && value.reserve_percent >= 0)) || !Array.isArray(value.jobs)
    || !value.jobs.every(job => exact(job, ['id', 'kind', 'vehicle', 'place', 'starts_at', 'pay_cents', 'paid']) && UUID.test(job.id)
      && ['booked', 'started', 'done'].includes(job.kind) && words(job.vehicle, 250) && words(job.place, 100)
      && typeof job.starts_at === 'string' && Number.isFinite(Date.parse(job.starts_at)) && Number.isSafeInteger(job.pay_cents) && job.pay_cents >= 0
      && ['waiting', 'held', 'sent'].includes(job.paid))
    || new Set(value.jobs.map(job => job.id)).size !== value.jobs.length) throw new Error('Your pay could not be verified.');
  return value;
}

const sum = jobs => jobs.reduce((total, job) => total + job.pay_cents, 0);
const soonest = (a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at);

/** The Pay page: money Skycar holds, the jobs it comes from, and what has been sent. An unpaid booking is listed but never counted.
 * @param {TechnicianPay} pay */
export function payOverview({ jobs }) {
  const held = jobs.filter(job => job.paid === 'held');
  return { held_cents: sum(held), held: held.length, coming: jobs.filter(job => job.paid !== 'sent').sort(soonest), sent: jobs.filter(job => job.paid === 'sent').sort((a, b) => soonest(b, a)) };
}

/** The Adelaide week, Monday to Sunday, that `now` is in: the same sum as the calendar's card. @param {TechnicianPay} pay @param {number} now */
export function thisWeek({ jobs }, now) {
  const today = DAY.format(now), at = Date.parse(today), monday = at - ((new Date(at).getUTCDay() + 6) % 7) * 86_400_000;
  const week = jobs.filter(job => { const day = Date.parse(DAY.format(Date.parse(job.starts_at))); return day >= monday && day < monday + 7 * 86_400_000; });
  return { jobs: week.length, cents: sum(week), unpaid_cents: sum(week.filter(job => job.paid === 'waiting')) };
}
