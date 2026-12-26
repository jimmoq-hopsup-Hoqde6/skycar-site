// Where a technician starts from and how far they go for a job. Distances are straight lines between postcodes.

export const TRAVEL_KM = Object.freeze([10, 15, 20, 25, 30, 40, 50, 75, 100]);
/** Suggested to a technician who hasn't chosen yet. */
export const DEFAULT_TRAVEL_KM = 25;

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const postcode = value => typeof value === 'string' && /^\d{4}$/.test(value);
const kilometres = value => Number.isInteger(value) && value >= 5 && value <= 100;
const count = value => Number.isInteger(value) && value >= 0;

/**
 * `base_postcode` and `travel_km` are null until the technician chooses.
 * @param {any} value @returns {{base_postcode:string|null,travel_km:number|null,postcodes:number,in_reach:number}}
 */
export function readTravel(value) {
  if (!object(value) || !count(value.postcodes) || !count(value.in_reach) || value.in_reach > value.postcodes ||
    !(value.base_postcode === null ? value.travel_km === null : postcode(value.base_postcode) && kilometres(value.travel_km))) throw new Error('Unsupported travel distance');
  return { base_postcode: value.base_postcode, travel_km: value.travel_km, postcodes: value.postcodes, in_reach: value.in_reach };
}

/** @param {any} value @returns {{base_postcode:string,travel_km:number}} */
export function readTravelCommand(value) {
  if (!object(value) || Object.keys(value).length !== 2 || !postcode(value.base_postcode) || !kilometres(value.travel_km)) throw new Error('Unsupported travel distance');
  return { base_postcode: value.base_postcode, travel_km: value.travel_km };
}

/** Postcodes are only placed to about 1 km, so short distances are not spelled out. @param {number} km */
export const aboutKm = km => km < 2 ? 'Less than 2 km' : `About ${Math.round(km)} km`;

/** An extra: anything unverifiable is left out. @param {unknown} value @returns {number|undefined} */
export const readKm = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1000 ? value : undefined;
