// The kinds of job a technician says they can do, and what each job needs. Only matching jobs are sent to them.

/** `service` is the staff-approved service each kind belongs to. */
export const JOB_TYPES = Object.freeze([
  { id: 'paint', service: 'repair', name: 'Scratch and paint repair', description: 'Scratches, scuffs, bumpers, and dents that need repainting.' },
  { id: 'pdr', service: 'repair', name: 'Paintless dent repair (PDR)', description: 'Dents pushed out without repainting, including bonnets and roofs.' },
  { id: 'wheels', service: 'repair', name: 'Wheel rim repair', description: 'Scraped or scuffed wheel rims.' },
  { id: 'other', service: 'repair', name: 'Anything that isn’t a car', description: 'Caravans, boats, jet skis, signs, shelves and other things to repair or paint.' },
  { id: 'cleaning', service: 'cleaning', name: 'Car cleaning', description: 'Cleaning the inside and outside of the car.' },
]);

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const known = (list, allowed) => Array.isArray(list) && new Set(list).size === list.length && list.every(item => allowed.includes(item));
const ids = JOB_TYPES.map(type => type.id);

/** Kinds a technician can tick, limited to the services staff approved. */
export const jobTypesFor = services => JOB_TYPES.filter(type => services.includes(type.service));

/** `job_types` is null until the technician has confirmed for the first time. */
export function readJobTypes(value) {
  if (!object(value) || !known(value.services, ['repair', 'cleaning']) || !value.services.length ||
    !(value.job_types === null || known(value.job_types, ids))) throw new Error('Unsupported job types');
  return { services: value.services, job_types: value.job_types };
}

export function readJobTypesCommand(value) {
  if (!object(value) || Object.keys(value).length !== 1 || !known(value.job_types, ids) || !value.job_types.length) throw new Error('Unsupported job types');
  return value.job_types;
}

/**
 * What the selected damage needs. A scratch needs paint on every panel. "dent" can be done by paint or paintless
 * repair; a dent in the bonnet or roof only by paintless repair. One technician does the whole job, so they must cover everything returned.
 * @param {readonly { parts: readonly string[], damage: string }[]} areas
 */
export function jobNeeds(areas) {
  return [...new Set(areas.flatMap(area => area.parts.map(part =>
    part.endsWith('-rim') ? 'wheels' : area.damage === 'scratch' ? 'paint' : ['bonnet', 'roof'].includes(part) ? 'pdr' : 'dent')))].sort();
}
