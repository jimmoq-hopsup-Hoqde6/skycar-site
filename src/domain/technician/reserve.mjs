// The technician's warranty reserve (D-024, docs/TECHNICIAN_RESERVE.md). The database owns the rules; this checks what is shown.

/** `practice` works with Stripe's test keys only. `on` covers real payouts.
 * @param {Record<string, string | undefined>} env */
export function reserveOn(env) {
  if (env.TECHNICIAN_RESERVE === 'practice') return Boolean(env.STRIPE_SECRET_KEY?.startsWith('sk_test_'));
  return env.TECHNICIAN_RESERVE === 'on';
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string';
const time = value => text(value) && Number.isFinite(Date.parse(value));
const cents = value => Number.isSafeInteger(value) && value >= 0;
function check(ok) { if (!ok) throw new Error('Unsupported reserve'); }

/** @typedef {{ kind: 'kept' | 'used' | 'released', amount_cents: number, at: string, note: string | null }} ReserveEntry */

/** @param {any} value */
export function readReserve(value) {
  check(object(value) && cents(value.percent) && cents(value.cap_cents) && cents(value.open_jobs) && Number.isSafeInteger(value.balance_cents)
    && [value.agreed_at, value.release_from].every(at => at === null || time(at)) && Array.isArray(value.entries)
    && value.entries.every(item => object(item) && ['kept', 'used', 'released'].includes(item.kind) && cents(item.amount_cents) && time(item.at) && (item.note === null || text(item.note))));
  return {
    percent: /** @type {number} */ (value.percent), cap_cents: /** @type {number} */ (value.cap_cents),
    agreed_at: /** @type {string | null} */ (value.agreed_at), balance_cents: /** @type {number} */ (value.balance_cents),
    open_jobs: /** @type {number} */ (value.open_jobs), release_from: /** @type {string | null} */ (value.release_from),
    entries: /** @type {ReserveEntry[]} */ (value.entries.map(({ kind, amount_cents, at, note }) => ({ kind, amount_cents, at, note }))),
  };
}

/** @param {any} value */
export function readReserves(value) {
  check(Array.isArray(value));
  return /** @type {any[]} */ (value).map(item => {
    check(object(item) && text(item.expert_id) && text(item.business_name) && Array.isArray(item.jobs)
      && item.jobs.every(job => object(job) && text(job.id) && text(job.details) && time(job.reported_at)));
    return { expert_id: /** @type {string} */ (item.expert_id), business_name: /** @type {string} */ (item.business_name),
      jobs: /** @type {{ id: string, details: string, reported_at: string }[]} */ (item.jobs.map(({ id, details, reported_at }) => ({ id, details, reported_at }))), ...readReserve(item) };
  });
}

/** "$45.50" as whole cents, or null.
 * @param {string} value */
export function dollarsToCents(value) {
  const match = /^\$?(\d{1,5})(?:\.(\d{1,2}))?$/.exec(value.trim().replace(',', ''));
  const total = match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : 0;
  return total > 0 ? total : null;
}
