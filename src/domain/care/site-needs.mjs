// What a technician needs at the customer's place (docs/DECISIONS.md D-022). Detailing is saved as the "cleaning" service.
const EVERY_JOB = ['An off-street spot, such as a driveway or garage', 'A power point within 20 metres of the work'];
const WATER = 'A water tap we can use';

/** @param {string} service */
export const siteNeeds = service => (service === 'cleaning' ? [...EVERY_JOB, WATER] : EVERY_JOB);
export const ALL_SITE_NEEDS = [...EVERY_JOB, `${WATER}, for cleaning and detailing only`];
