// Cleaning and detailing packages (D-027). Technicians price each one for three car sizes; customers book at that price.
// Ids and limits match 20270121090000_care_cleaning_prices.sql and 20270206090000_care_cleaning_plans.sql.
// `includes` is what the customer sees and what the booking says; `leaves` says what it doesn't cover. Only `regular` ones repeat (D-042).
import { careJobPrice } from './pricing.mjs';

const WASH = ['Hand wash and dry', 'Wheels, tyres and arches', 'Windows and mirrors outside', 'Door frames wiped'];
const DEEP = ['Full vacuum, with pet hair removed', 'Seats, carpets and mats shampooed', 'Leather cleaned and conditioned', 'Vents, seams and seat rails cleaned', 'Windows inside'];
const PAINT = ['Bugs, tar and bonded dirt removed', 'Wax or sealant to protect the paint'];

const INSIDE = ['Vacuum: seats, carpets, mats and boot', 'Dashboard, doors and console wiped'];

export const CLEANING_PACKAGES = Object.freeze([
  { id: 'basic_interior', name: 'Basic interior', group: 'cleaning', regular: true, detail: 'A quick tidy inside, with clean windows.', minutes: 45,
    includes: [...INSIDE, 'All windows, inside and outside'], leaves: 'Washing the outside, stains and heavy pet hair' },
  { id: 'exterior', name: 'Exterior clean', group: 'cleaning', regular: true, detail: 'A proper hand wash outside.', minutes: 45, includes: WASH, leaves: 'Anything inside the car' },
  { id: 'inside_out', name: 'Inside and out', group: 'cleaning', regular: true, detail: 'The regular clean for the whole car.', minutes: 90,
    includes: [...WASH, ...INSIDE, 'Windows inside'], leaves: 'Stains, heavy pet hair and polishing' },
  { id: 'deep_interior', name: 'Deep interior clean', group: 'detailing', detail: 'For stains, pet hair and family cars.', minutes: 150, includes: DEEP, leaves: 'Washing the outside' },
  { id: 'exterior_detail', name: 'Exterior detail and polish', group: 'detailing', detail: 'Brings the shine back.', minutes: 240,
    includes: [...WASH, 'One-step machine polish', ...PAINT], leaves: 'Anything inside the car, and scratch repair' },
  { id: 'full_detail', name: 'Full detail', group: 'detailing', detail: 'Everything inside and out, with paint protection.', minutes: 300, includes: [...DEEP, ...WASH, ...PAINT], leaves: 'Machine polish and scratch repair' },
  { id: 'pre_sale', name: 'Pre-sale detail', group: 'detailing', detail: 'Selling your car? Ready for photos and buyers.', minutes: 360,
    includes: [...DEEP, ...WASH, 'One-step machine polish', ...PAINT, 'Engine bay wiped down', 'Boot and spare wheel area cleaned'], leaves: 'Scratch and dent repair, which you can book separately' },
]);

/** How often a regular clean can repeat, in weeks. Matches the database. */
export const PLAN_WEEKS = Object.freeze([2, 4]);
export const planText = weeks => `every ${weeks} weeks`;
/** The number of weeks, or null for a single clean. Anything else is an error. */
export function readPlanWeeks(value) {
  if (value === null || value === undefined) return null;
  if (!PLAN_WEEKS.includes(value)) throw new Error('Unsupported cleaning plan');
  return value;
}

/** The package and rhythm chosen before the car scan, checked, as "&package=…&every=…" for the next page's address. */
export function cleaningWish(query) {
  const item = cleaningPackage(query?.package), weeks = PLAN_WEEKS.find(value => String(value) === query?.every);
  return `${item ? `&package=${item.id}` : ''}${weeks && item?.regular !== undefined ? `&every=${weeks}` : ''}`;
}

/** A booking's plan as the page needs it, or null when there is none or it can't be read. */
export function readCleaningPlan(value) {
  const when = value?.next_at;
  if (!object(value) || !PLAN_WEEKS.includes(value.every_weeks) || typeof value.active !== 'boolean' || typeof value.latest !== 'boolean' ||
    typeof value.last_visit !== 'string' || typeof when !== 'string' || !Number.isFinite(Date.parse(when))) return null;
  return { every_weeks: value.every_weeks, active: value.active, latest: value.latest, last_visit: value.last_visit, next_at: when,
    next_visit: typeof value.next_visit === 'string' ? value.next_visit : null, expert_id: typeof value.expert_id === 'string' ? value.expert_id : null,
    address: typeof value.address === 'string' ? value.address : '' };
}

export const CAR_SIZES = Object.freeze([
  { id: 'small', name: 'Small', detail: 'Hatchback or small car' },
  { id: 'medium', name: 'Medium', detail: 'Sedan, wagon or small SUV' },
  { id: 'large', name: 'Large', detail: 'Large SUV, 4WD, ute or van' },
]);

export const PRICE_LIMITS = Object.freeze({ min: 2000, max: 500000 });
export const TIME_CHOICES = Object.freeze([30, 45, 60, 75, 90, 105, 120, 150, 180, 210, 240, 300, 360, 420, 480, 540, 600]);
/** An unpaid time is let go after this long. Matches care_cleaning_unpaid. */
export const PAY_WITHIN_MINUTES = 60;

export const cleaningPackage = id => CLEANING_PACKAGES.find(item => item.id === id);
export const carSize = id => CAR_SIZES.find(item => item.id === id);
/** The size to start from for a scanned car. The customer can change it. */
export const sizeForStyle = style => ({ hatch: 'small', ute: 'large', van: 'large' })[style] ?? 'medium';

/** What is written on the booking. */
export function cleaningScope(packageId, sizeId) {
  const item = cleaningPackage(packageId), size = carSize(sizeId);
  if (!item || !size) throw new Error('Unsupported cleaning choice');
  return `${item.name}, ${size.name.toLowerCase()} car. ${item.includes.join('. ')}.`;
}

export function durationText(minutes) {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return [hours && `${hours} hr`, rest && `${rest} min`].filter(Boolean).join(' ');
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => object(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

/** The free time closest to the usual one, if it is on the same Adelaide day. */
export function usualTime(times, wanted) {
  const goal = Date.parse(wanted), day = value => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Adelaide' }).format(value);
  if (!Number.isFinite(goal)) return null;
  const near = times.filter(time => day(Date.parse(time)) === day(goal)).sort((a, b) => Math.abs(Date.parse(a) - goal) - Math.abs(Date.parse(b) - goal));
  return near[0] ?? null;
}

/** { package, size } from a customer, or an error. */
export function readCleaningChoice(value) {
  if (!exact(value, ['package', 'size']) || !cleaningPackage(value.package) || !carSize(value.size)) throw new Error('Unsupported cleaning choice');
  return { package: value.package, size: value.size };
}

function readPrices(value) {
  if (!Array.isArray(value) || value.length > CLEANING_PACKAGES.length * CAR_SIZES.length) throw new Error('Unsupported cleaning prices');
  const seen = new Set();
  return value.map(row => {
    const key = `${row?.package}:${row?.size}`;
    if (!exact(row, ['package', 'size', 'price_cents', 'minutes']) || !cleaningPackage(row.package) || !carSize(row.size) || seen.has(key) ||
      !Number.isInteger(row.price_cents) || row.price_cents < PRICE_LIMITS.min || row.price_cents > PRICE_LIMITS.max || !TIME_CHOICES.includes(row.minutes)) throw new Error('Unsupported cleaning prices');
    seen.add(key);
    return { package: row.package, size: row.size, price_cents: row.price_cents, minutes: row.minutes };
  });
}

export function readCleaningPricesCommand(value) {
  if (!exact(value, ['prices'])) throw new Error('Unsupported cleaning prices');
  return readPrices(value.prices);
}

/** A technician's own list. `open` is false while Skycar has price lists switched off. */
export function readCleaningPrices(value) {
  if (!object(value) || typeof value.open !== 'boolean' || typeof value.offers_cleaning !== 'boolean') throw new Error('Unsupported cleaning prices');
  return { open: value.open, offers_cleaning: value.offers_cleaning, prices: readPrices(value.prices) };
}

/** Rows from care_cleaning_offers, as the customer may see them: totals only, never the technician's own price. */
export function customerOffers(rows) {
  return rows.map(row => ({
    expert_id: row.expert_id, name: row.name, package: row.package, total_cents: careJobPrice(row.price_cents).total_cents, minutes: row.minutes,
    next_start: row.next_start, rating_average: row.rating_average === null ? null : Number(row.rating_average), rating_count: Number(row.rating_count),
  }));
}

export function readCustomerOffers(value) {
  if (!Array.isArray(value) || value.some(row => !object(row) || typeof row.expert_id !== 'string' || typeof row.name !== 'string' || !cleaningPackage(row.package) ||
    !Number.isInteger(row.total_cents) || row.total_cents < 1 || !Number.isInteger(row.minutes) || !Number.isFinite(Date.parse(row.next_start)) ||
    !(row.rating_average === null || Number.isFinite(row.rating_average)) || !Number.isInteger(row.rating_count))) throw new Error('Unsupported cleaning offers');
  return value;
}

/**
 * Free start times by Adelaide day, in order.
 * @param {readonly string[]} times
 * @returns {{ name: string, times: string[] }[]}
 */
export function timesByDay(times) {
  const day = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', weekday: 'short', day: 'numeric', month: 'short' });
  const days = new Map();
  for (const time of times) { const key = day.format(new Date(time)).replace(',', ''); days.set(key, [...(days.get(key) ?? []), time]); }
  return [...days].map(([name, list]) => ({ name, times: list }));
}
