// Bookings sent without an account, for the person who proved they own the email on them (docs/GUEST_GARAGE.md).
import { sameGarageCar } from '../../domain/garage/car-looks.ts';
import { validateVehicleInput } from '../../domain/garage/vehicles.mjs';

const SAFE = ['NOT_FOUND', 'INVALID_TRANSITION', 'VALIDATION_FAILED'];
export class GuestBookingError extends Error { constructor(code) { super(code); this.code = code; } }
const fail = error => { throw new GuestBookingError(error?.code === 'P0001' && SAFE.includes(error.message) ? error.message : 'UNAVAILABLE'); };
const check = ({ data, error }) => { if (error) fail(error); return data; };

// 0400 000 000, +61 400 000 000 and 61400000000 are one number.
const digits = value => String(value ?? '').replace(/\D/g, '').replace(/^61(?=\d{9}$)/, '0');

/** From another phone the email alone isn't enough: anyone can mistype one. So the booking's own phone number is asked for too. */
export async function samePhone(trusted, id, phone) {
  const booking = check(await trusted.from('care_guest_requests').select('payload').eq('id', id).maybeSingle());
  const given = digits(phone);
  return given.length >= 8 && given === digits(booking?.payload?.phone);
}

/** The scanned car from a booking, or null. A car that can't be read never stops the booking. */
export function readGuestCar(value) {
  try { return validateVehicleInput(value, 'create'); } catch { return null; }
}

/** Keeps the car beside a new booking. Never throws: the booking matters more. */
export async function keepGuestCar(client, requestId, car) {
  if (!car) return;
  try { check(await client.rpc('care_keep_guest_car', { p_request: requestId, p_car: car })); }
  catch { console.error(JSON.stringify({ event: 'guest_car_not_saved', id: requestId })); }
}

/** `trusted` asks for this user only. The database compares the confirmed email of the account with the booking. */
export async function guestBookings(trusted, userId) {
  const found = check(await trusted.rpc('care_guest_bookings', { p_user: userId }));
  if (!Array.isArray(found?.waiting) || !Array.isArray(found.added)) fail();
  return found;
}

const words = value => (value ?? '').trim().toLowerCase();
/** The Garage car this is: the same plate, or for a car without one the same make, model and years. */
export function matchingCar(cars, car) {
  return cars.find(saved => sameGarageCar(saved, car))
    ?? (car.registration ? undefined : cars.find(saved => !saved.registration && words(saved.make) === words(car.make) && words(saved.model) === words(car.model)
      && (saved.year ?? null) === (car.year ?? null) && (saved.year_to ?? null) === (car.year_to ?? null)));
}

async function garageCarFor({ session, userId, booking, requestId }) {
  const car = readGuestCar(booking.car);
  if (!car) return null;
  const cars = check(await session.from('vehicles').select('id,make,model,year,year_to,registration,registration_state').eq('owner_id', userId).is('archived_at', null).limit(1000));
  const own = matchingCar(cars, car);
  if (own) return own.id;
  // The booking's own id is the key, so trying again never adds the car twice.
  return check(await session.rpc('garage_mutate_vehicle', { p_command: 'create', p_vehicle_id: null, p_payload: car, p_key: booking.id, p_request_id: requestId })).id;
}

/** "Add to my Garage" or "Not mine". `session` acts as the customer, `trusted` is the server. */
export async function answerGuestBooking({ session, trusted, userId, id, mine, requestId }) {
  const { waiting, added } = await guestBookings(trusted, userId);
  if (mine && added.some(item => item.id === id)) return;
  const booking = waiting.find(item => item.id === id);
  const vehicle = mine && booking ? await garageCarFor({ session, userId, booking, requestId }) : null;
  check(await trusted.rpc('care_answer_guest_booking', { p_user: userId, p_request: id, p_mine: mine, p_vehicle: vehicle }));
}
