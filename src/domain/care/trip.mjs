// The technician's drive to a confirmed booking. Shared by the server, the technician's job and the customer's booking.
// It holds what the technician tells us, never their location.
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const day = value => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Adelaide' }).format(value);

export const DRIVE_MINUTES = Object.freeze([10, 20, 30, 45, 60, 90]);

/** @returns {{ action: 'set_off' | 'pause' | 'resume' | 'arrive', payload: { eta_minutes?: number | null } }} */
export function readTripCommand(value) {
  if (!record(value) || Object.keys(value).some(key => !['action', 'payload'].includes(key)) || !['set_off', 'pause', 'resume', 'arrive'].includes(value.action) || !record(value.payload)) throw new Error('Unsupported trip command');
  const keys = Object.keys(value.payload), eta = value.payload.eta_minutes;
  const valid = ['set_off', 'resume'].includes(value.action)
    ? keys.length === 1 && keys[0] === 'eta_minutes' && (eta === null || (Number.isInteger(eta) && eta >= 1 && eta <= 240))
    : keys.length === 0;
  if (!valid) throw new Error('Unsupported trip command');
  return value;
}

// A job soon after midnight can be set off for the evening before. The longest drive a technician can give is four hours.
const EARLIEST_MS = 4 * 3_600_000;
/** Whether the technician may set off now. The database checks it again. @returns {'ready' | 'too_early' | 'over'} */
export function tripWindow(startsAt, endsAt, now = Date.now()) {
  if (now >= Date.parse(endsAt)) return 'over';
  const starts = Date.parse(startsAt);
  return day(now) < day(starts) && now < starts - EARLIEST_MS ? 'too_early' : 'ready';
}

/**
 * `trip` is null until the technician taps that they're on their way, or already there. `paid` and `other`, the job that
 * is their next one right now when it isn't this one, are only sent to the technician on the job.
 * @returns {{ state: string, paid?: boolean, other?: null | { id: string, starts_at: string }, trip: null | { status: 'driving' | 'paused' | 'arrived', set_off_at: string, expected_at: string | null, arrived_at: string | null } }}
 */
export function readTripView(value) {
  const trip = value?.trip;
  if (!record(value) || typeof value.state !== 'string' || (value.paid !== undefined && typeof value.paid !== 'boolean')
    || !(value.other == null || (record(value.other) && typeof value.other.id === 'string' && instant(value.other.starts_at)))
    || !(trip === null || (record(trip) && ['driving', 'paused', 'arrived'].includes(trip.status) && instant(trip.set_off_at)
      && (trip.expected_at === null || (trip.status === 'driving' && instant(trip.expected_at)))
      && (trip.status === 'arrived' ? instant(trip.arrived_at) : trip.arrived_at === null)))) throw new Error('Unsupported trip');
  return value;
}

/** A normal Google Maps link: needs no account or key, and opens the app on a phone. Null without a street address. */
export function directionsUrl(contact) {
  if (!contact?.address?.trim()) return null;
  const place = [contact.address, `${contact.suburb ?? ''} ${contact.postcode ?? ''}`, 'Australia'].map(part => part.trim()).filter(Boolean).join(', ');
  return `https://www.google.com/maps/dir/?${new URLSearchParams({ api: '1', destination: place, travelmode: 'driving', dir_action: 'navigate' })}`;
}

/** Confirmed work, soonest first, grouped by Adelaide day. */
export function jobSchedule(jobs) {
  const days = new Map();
  const booked = jobs.filter(job => job.access === 'selected' && job.appointment && ['scheduled', 'in_progress'].includes(job.state));
  for (const job of booked.sort((a, b) => Date.parse(a.appointment.starts_at) - Date.parse(b.appointment.starts_at))) {
    const key = day(Date.parse(job.appointment.starts_at));
    days.set(key, [...(days.get(key) ?? []), job]);
  }
  return [...days].map(([key, list]) => ({ day: key, jobs: list }));
}

/** The schedule's word for each trip, by job. Only an extra: the list works without it. @returns {value is Record<string, 'driving' | 'paused' | 'arrived'>} */
export const isTripList = value => record(value) && Object.values(value).every(status => ['driving', 'paused', 'arrived'].includes(status));

/** Today's first booking that hasn't started, when the technician hasn't said they're on their way to any job. */
export function jobToTap(days, trips, now = Date.now()) {
  if (!trips || Object.values(trips).some(status => status !== 'paused')) return null;
  const today = days.find(({ day: key }) => isToday(key, now));
  return today?.jobs.find(job => job.state === 'scheduled' && !trips[job.id])?.id ?? null;
}

export const isToday = (key, now = Date.now()) => key === day(now);
