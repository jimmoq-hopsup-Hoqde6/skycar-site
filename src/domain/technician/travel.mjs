// Where a technician starts from and how far they go for a job. Distances are straight lines between postcodes.

export const RADIUS = Object.freeze({ min: 5, max: 100, step: 5 });
/** Suggested to a technician who hasn't chosen yet. */
export const DEFAULT_TRAVEL_KM = 25;

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const postcode = value => typeof value === 'string' && /^\d{4}$/.test(value);
const kilometres = value => Number.isInteger(value) && value >= 5 && value <= 100;
const count = value => Number.isInteger(value) && value >= 0;

const coordinate = (value, limit) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;

/**
 * `base_postcode` and `travel_km` are null until the technician chooses. `distances` has one entry for each approved
 * postcode, null when it can't be measured. `located_at` is null unless a shared location counts right now.
 * @param {any} value @returns {{base_postcode:string|null,travel_km:number|null,postcodes:number,in_reach:number,distances:(number|null)[],sharing:boolean,located_at:string|null}}
 */
export function readTravel(value) {
  if (!object(value) || !count(value.postcodes) || !count(value.in_reach) || value.in_reach > value.postcodes || typeof value.sharing !== 'boolean' ||
    !Array.isArray(value.distances) || value.distances.length !== value.postcodes || value.distances.some(km => km !== null && !(typeof km === 'number' && km >= 0)) ||
    !(value.located_at === null || (value.sharing && typeof value.located_at === 'string' && Number.isFinite(Date.parse(value.located_at)))) ||
    !(value.base_postcode === null ? value.travel_km === null : postcode(value.base_postcode) && kilometres(value.travel_km))) throw new Error('Unsupported travel distance');
  return { base_postcode: value.base_postcode, travel_km: value.travel_km, postcodes: value.postcodes, in_reach: value.in_reach, distances: value.distances, sharing: value.sharing, located_at: value.located_at };
}

/** How many approved postcodes a radius would cover. @param {{distances:(number|null)[]}} saved @param {number} km */
export const reachOf = (saved, km) => saved.distances.filter(distance => distance === null || distance <= km).length;

/** Is a shared location old enough to renew? @param {{sharing:boolean,located_at:string|null}} saved */
export const locationDue = (saved, now = Date.now()) => saved.sharing && (!saved.located_at || now - Date.parse(saved.located_at) > 10 * 60000);

/**
 * Either the postcode and distance, or the location: null stops sharing and deletes it.
 * @param {any} value @returns {{base_postcode:string,travel_km:number}|{location:{lat:number,lng:number}|null}}
 */
export function readTravelCommand(value) {
  const keys = object(value) ? Object.keys(value) : [];
  if (keys.length === 1 && keys[0] === 'location') {
    const place = value.location;
    if (place === null) return { location: null };
    if (object(place) && Object.keys(place).length === 2 && coordinate(place.lat, 90) && coordinate(place.lng, 180)) return { location: { lat: place.lat, lng: place.lng } };
  } else if (keys.length === 2 && postcode(value.base_postcode) && kilometres(value.travel_km)) return { base_postcode: value.base_postcode, travel_km: value.travel_km };
  throw new Error('Unsupported travel distance');
}

/** Postcodes are only placed to about 1 km, so short distances are not spelled out. @param {number} km */
export const aboutKm = km => km < 2 ? 'Less than 2 km' : `About ${Math.round(km)} km`;

/** An extra: anything unverifiable is left out. @param {unknown} value @returns {number|undefined} */
export const readKm = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 1000 ? value : undefined;
