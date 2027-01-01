// Pausing a technician (D-066): what staff see, and what they send.
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const text = value => typeof value === 'string';
const time = value => text(value) && Number.isFinite(Date.parse(value));
const optional = (value, valid) => value === null || valid(value);
function check(ok) { if (!ok) throw new Error('Unsupported pause'); }

export const PAUSE_STATES = Object.freeze({
  booking_requested: 'Chosen, no time agreed yet', scheduled: 'Booked', in_progress: 'Work under way', cancellation_requested: 'Customer asked to cancel', completed: 'Has to come back to fix a problem',
});

/** @param {any} value */
export function readPauses(value) {
  check(Array.isArray(value));
  return /** @type {any[]} */ (value).map(item => {
    check(item && uuid(item.expert_id) && text(item.business_name) && Array.isArray(item.before) && Array.isArray(item.jobs)
      && optional(item.paused, pause => time(pause.at) && optional(pause.by, text) && text(pause.reason))
      && item.before.every(pause => time(pause.at) && time(pause.ended_at) && optional(pause.by, text) && optional(pause.ended_by, text) && text(pause.reason))
      && item.jobs.every(job => uuid(job.request_id) && Object.hasOwn(PAUSE_STATES, job.state) && optional(job.customer, text) && optional(job.starts_at, time)));
    return {
      expert_id: /** @type {string} */ (item.expert_id), business_name: /** @type {string} */ (item.business_name),
      paused: /** @type {{ at: string, by: string | null, reason: string } | null} */ (item.paused),
      before: /** @type {{ at: string, by: string | null, reason: string, ended_at: string, ended_by: string | null }[]} */ (item.before),
      jobs: /** @type {{ request_id: string, customer: string | null, starts_at: string | null, state: keyof typeof PAUSE_STATES }[]} */ (item.jobs),
    };
  });
}

/** `{ expert_id, paused: true, reason }` or `{ expert_id, paused: false }`. @param {any} value */
export function readPauseCommand(value) {
  check(value && typeof value === 'object' && uuid(value.expert_id) && typeof value.paused === 'boolean'
    && Object.keys(value).sort().join() === (value.paused ? 'expert_id,paused,reason' : 'expert_id,paused'));
  const reason = value.paused && text(value.reason) ? value.reason.trim() : null;
  check(!value.paused || (reason && reason.length >= 3 && reason.length <= 1000));
  return { expert_id: /** @type {string} */ (value.expert_id), paused: /** @type {boolean} */ (value.paused), reason: /** @type {string | null} */ (reason) };
}
