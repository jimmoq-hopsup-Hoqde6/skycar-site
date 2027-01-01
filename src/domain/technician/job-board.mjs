// Sorts a technician's jobs by what they have to do next (docs/TECHNICIAN_INBOX.md). Shared by the server and the inbox.
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Adelaide' });
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const instant = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const one = (...values) => value => value === null || values.includes(value);
const CHECKS = {
  // The start the customer pays extra for, while the 24-hour service still counts.
  rush: value => value === null || instant(value),
  // Null when it couldn't be read: the job is then never called paid.
  paid: one(true, false),
  // The drive to a booked job. 'none' until they say they're on their way, and null when it couldn't be read.
  trip: one('none', 'driving', 'paused', 'arrived'),
  // Who suggested the open time, while the two agree on one.
  time_from: one('technician', 'customer'),
  answer: one('waiting', 'finished', 'problem'),
  fix: one('needs_time', 'time_offered', 'booked', 'support'),
  fix_at: value => value === null || instant(value),
};
/** @typedef {{ rush: string | null, paid: boolean | null, trip: 'none' | 'driving' | 'paused' | 'arrived' | null, time_from: 'technician' | 'customer' | null, answer: 'waiting' | 'finished' | 'problem' | null, fix: 'needs_time' | 'time_offered' | 'booked' | 'support' | null, fix_at: string | null }} Mark */
/** @typedef {{ id: string, state: string, access: string, created_at: string, appointment: { starts_at: string, ends_at: string } | null }} BoardJob */
/** `tone`: green is settled, amber needs care, red is a problem, blue is under way, plain is none of these.
 * @typedef {{ group: 'you' | 'booked' | 'them' | 'done', tone: 'green' | 'amber' | 'red' | 'blue' | 'plain', label: string, at: string | null, rush: string | null }} Place */

/** @type {Mark} */
export const NO_MARK = Object.freeze({ rush: null, paid: null, trip: null, time_from: null, answer: null, fix: null, fix_at: null });

/** What the server knows about the technician's own jobs, by job. @param {any} value @param {string[]} ids @returns {Record<string, Mark>} */
export function readMarks(value, ids) {
  if (!plain(value) || !Object.entries(value).every(([id, mark]) => ids.includes(id) && plain(mark)
    && Object.keys(mark).length === Object.keys(CHECKS).length && Object.entries(CHECKS).every(([key, check]) => Object.hasOwn(mark, key) && check(mark[key])))) throw new Error('Unsupported job marks');
  return value;
}

/** Where one job belongs and what it says. @param {BoardJob} job @param {Mark} [mark] @param {number} [now] @returns {Place} */
export function placeJob(job, mark = NO_MARK, now = Date.now()) {
  const at = job.appointment?.starts_at ?? null;
  const open = ['booking_requested', 'scheduled'].includes(job.state) && mark.rush !== null && Date.parse(mark.rush) > now;
  /** @type {(group: Place['group'], tone: Place['tone'], label: string, when?: string | null) => Place} */
  const place = (group, tone, label, when = at) => ({ group, tone, label, at: when, rush: open ? mark.rush : null });
  if (job.access === 'invited') return job.state === 'quotes_ready' ? place('them', 'plain', 'Customer is comparing prices') : place('you', 'plain', 'Waiting for your price');
  if (job.state === 'booking_requested') return mark.time_from === 'technician' ? place('them', 'plain', 'Waiting for the customer to accept your time') : place('you', 'amber', mark.time_from === 'customer' ? 'The customer suggested a time' : 'Agree on a day and time');
  if (job.state === 'in_progress') return place('you', 'blue', 'Work started');
  if (job.state === 'scheduled') {
    // The one job they are on their way to, or at (D-059).
    if (mark.trip === 'driving') return place('you', 'blue', 'Your next job: you’re on your way');
    if (mark.trip === 'arrived') return place('you', 'blue', 'Your next job: you’ve arrived');
    if (job.appointment && Date.parse(job.appointment.ends_at) <= now) return place('you', 'amber', 'The booked time has passed');
    if (mark.trip === 'paused') return place('booked', 'amber', 'Trip paused');
    return mark.paid === true ? place('booked', 'green', 'Confirmed and paid') : mark.paid === false ? place('booked', 'amber', 'Not paid yet') : place('booked', 'plain', 'Booked');
  }
  if (job.state === 'cancellation_requested') return place('them', 'red', 'Cancellation requested');
  if (mark.answer === 'problem' || mark.fix) {
    if (mark.fix === 'booked' && mark.fix_at) return place('booked', 'amber', 'Return visit booked', mark.fix_at);
    if (mark.fix === 'time_offered') return place('them', 'amber', 'Waiting for the customer to accept your return time');
    if (mark.fix === 'support') return place('them', 'red', 'Skycar is helping with a problem');
    return place('you', 'red', 'The customer reported a problem');
  }
  return mark.answer === 'waiting' ? place('them', 'plain', 'Waiting for the customer to sign off') : place('done', 'green', 'Finished');
}

/** @template {BoardJob} T @param {T[]} jobs @param {Record<string, Mark>} [marks] @param {number} [now] */
export function jobBoard(jobs, marks = {}, now = Date.now()) {
  const rows = jobs.map(job => ({ job, ...placeJob(job, marks[job.id], now) }));
  const urgency = { red: 0, blue: 1, amber: 2, plain: 3, green: 4 };
  const time = value => value === null ? Infinity : Date.parse(value), sooner = (a, b) => a === b ? 0 : a - b;
  const pick = group => rows.filter(row => row.group === group);
  const soonest = (a, b) => sooner(time(a.at), time(b.at));
  /** @type {{ day: string | null, rows: typeof rows }[]} */
  const days = [];
  for (const row of pick('booked').sort(soonest)) {
    const day = row.at === null ? null : DAY.format(new Date(row.at));
    const last = days.at(-1);
    if (last && last.day === day) last.rows.push(row); else days.push({ day, rows: [row] });
  }
  // Finished jobs by Adelaide month, newest first.
  /** @type {{ month: string, rows: typeof rows }[]} */
  const months = [];
  const ended = row => row.at ?? row.job.created_at;
  for (const row of pick('done').sort((a, b) => time(ended(b)) - time(ended(a)))) {
    const month = DAY.format(new Date(ended(row))).slice(0, 7), last = months.at(-1);
    if (last?.month === month) last.rows.push(row); else months.push({ month, rows: [row] });
  }
  // Today's first booking they can still set off for, while no other job is the next one.
  const trip = row => marks[row.job.id]?.trip, going = rows.some(row => row.job.state === 'scheduled' && ['driving', 'arrived'].includes(trip(row)));
  const today = days.find(({ day }) => day === DAY.format(now));
  const tap = going ? null : today?.rows.find(row => row.job.state === 'scheduled' && trip(row) === 'none' && marks[row.job.id].paid === true)?.job.id ?? null;
  return {
    tap,
    // A 24-hour job comes first, then a problem, then work that is under way.
    you: pick('you').sort((a, b) => sooner(time(a.rush), time(b.rush)) || urgency[a.tone] - urgency[b.tone] || soonest(a, b)),
    days, them: pick('them').sort(soonest),
    months,
  };
}
