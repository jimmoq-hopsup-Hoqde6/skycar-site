// Who must take before and after photos (D-019). The database has the same rule in care_job_fewest_photos.
/** Every repair and paint job, "Something else" included. For cleaning and detailing they are optional. */
export const jobPhotosRequired = service => service !== 'cleaning';

const count = value => Number.isInteger(value) && value >= 0 && value <= 3;
/**
 * The technician's photos from return visits, oldest first: how many before and after photos each visit has.
 * @returns {{ round: number, before: number, after: number }[]}
 */
export function readFixVisits(value) {
  if (!Array.isArray(value) || value.some(visit => !visit || typeof visit !== 'object' || !Number.isInteger(visit.round) || visit.round < 1 || !count(visit.before) || !count(visit.after))) throw new Error('Unsupported return visit photos');
  return value.map(({ round, before, after }) => ({ round, before, after }));
}
