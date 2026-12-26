// What a waiting customer sees (D-030). The times come from care_waits in the database.
const ZONE = 'Australia/Adelaide';
const day = date => new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, dateStyle: 'short' }).format(date);

/** "2:15 pm", "8:30 am tomorrow" or "8:30 am on Monday", in Adelaide time. */
export function waitTime(value, now) {
  const at = new Date(value);
  const time = new Intl.DateTimeFormat('en-AU', { timeZone: ZONE, hour: 'numeric', minute: '2-digit', hour12: true }).format(at).replace(/\s/g, ' ').toLowerCase();
  if (day(at) === day(new Date(now))) return time;
  if (day(at) === day(new Date(now + 86400000))) return `${time} tomorrow`;
  return `${time} on ${new Intl.DateTimeFormat('en-AU', { timeZone: ZONE, weekday: 'long' }).format(at)}`;
}

/**
 * @typedef {{ kind: 'quote' | 'booking', asked: number, asked_first: boolean, due_at: string, chased: boolean, emails: boolean }} Wait
 * @param {any} value
 * @returns {Wait | undefined} undefined when there is nothing to show, or the answer can't be read.
 */
export function readWait(value) {
  if (!value || typeof value !== 'object' || !['quote', 'booking'].includes(value.kind) || !Number.isInteger(value.asked) || value.asked < 0
    || typeof value.due_at !== 'string' || !Number.isFinite(Date.parse(value.due_at))) return undefined;
  return { kind: value.kind, asked: value.asked, asked_first: value.asked_first === true, due_at: value.due_at, chased: value.chased === true, emails: value.emails === true };
}

const people = count => count === 1 ? '1 technician' : `${count} technicians`;

/**
 * The one line about now and the one about what comes next, for a request without a quote.
 * @param {{ wait?: Wait, sentAt: string, now: number, name?: string }} request
 */
export function quoteWait({ wait, sentAt, now, name }) {
  // The job goes out within seconds. If the record of it is missing for longer, don't pretend to be connecting.
  if (!wait) return now - Date.parse(sentAt) < 120000
    ? { stage: 'connecting', title: 'Connecting you to available technicians', next: 'This takes a few seconds.' }
    : { stage: 'waiting', title: 'We’re finding you a technician', next: 'Your request is saved. Quotes appear here as soon as they arrive.' };
  if (!wait.asked) return { stage: 'none', title: 'No technician near you is free yet',
    next: wait.chased ? 'Skycar staff have been told, and we keep checking for someone who can do it.' : 'We keep checking for someone who can do it.' };
  const title = wait.asked_first && name ? `Sent to ${name}` : `Sent to ${people(wait.asked)} near you`;
  if (now < Date.parse(wait.due_at)) return { stage: 'waiting', title, next: wait.asked_first
    ? `We expect an answer by ${waitTime(wait.due_at, now)}. After that, we ask every technician who can do it.`
    : `We aim to have your first quote by ${waitTime(wait.due_at, now)}.` };
  return { stage: 'late', title: 'This is taking longer than it should',
    next: wait.chased ? 'No quote yet, so Skycar staff have been told to follow it up. Technicians can still answer.' : 'No quote yet. Technicians can still see your job and answer.' };
}

/** The same, for a chosen quote that Skycar still has to confirm. */
export function bookingWait({ wait, now }) {
  if (!wait) return null;
  return now < Date.parse(wait.due_at) ? { stage: 'waiting', next: `We aim to confirm it by ${waitTime(wait.due_at, now)}.` }
    : { stage: 'late', next: wait.chased ? 'This is taking longer than it should. Skycar staff have been told again.' : 'This is taking longer than it should. Your time is still requested.' };
}

/** How many have answered, above the quotes. */
export function answeredText(asked, quotes) {
  return asked > quotes ? `${quotes} of ${people(asked)} ${quotes === 1 ? 'has' : 'have'} sent a quote. Choose now, or wait for more.` : null;
}
