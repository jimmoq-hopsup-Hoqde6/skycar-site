// The technician's way through a booked job, one step at a time (D-060).
export const JOB_STEPS = ['drive', 'arrive', 'before', 'price', 'after', 'done'];

/** Short names for the row of steps. */
export const STEP_NAMES = { drive: 'Drive', arrive: 'Arrive', before: 'Before', price: 'Price', after: 'After', done: 'Done' };

/**
 * The step to do now, or 'finished'. Only saved facts move it on, so a refresh or another phone shows the same step.
 * @param {{ state: string, trip: 'driving'|'paused'|'arrived'|null, before: number, after: number, skipped?: string }} job
 *   `before` and `after`: saved photos. `skipped`: an optional photo step this technician passed over.
 * @returns {string|null} null when the job isn't at a stage with steps
 */
export function jobStep({ state, trip, before, after, skipped }) {
  if (state === 'completed') return 'finished';
  if (state === 'in_progress') return after > 0 || skipped === 'after' ? 'done' : 'after';
  if (state !== 'scheduled') return null;
  if (trip === 'driving' || trip === 'paused') return 'arrive';
  if (trip !== 'arrived') return 'drive';
  return before > 0 || skipped === 'before' ? 'price' : 'before';
}
