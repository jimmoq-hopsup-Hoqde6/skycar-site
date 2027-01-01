// What a customer hasn't opened yet: a technician's quote, message, suggested time or yes to theirs, or a payment by someone else
// (docs/REPLIES.md). Shared by the server, which finds them, and the note that shows them.
const DAY = 86_400_000;
const WAITING = ['review', 'quotes_ready', 'booking_requested', 'scheduled', 'in_progress'];
// Something older was seen long ago or is no longer news.
const NEWS_FOR = 7 * DAY, AGREED_FOR = DAY, WATCH_FOR = 30 * DAY;
export const REPLY_KINDS = ['quote', 'message', 'time', 'agreed', 'paid'];
const text = value => typeof value === 'string' && value.length > 0;
const at = value => Date.parse(value);

/**
 * Finds the unread answers in what the database holds about one customer's jobs.
 * `waiting`: a technician can still answer one of them, so it is worth asking again.
 */
export function findReplies({ jobs, journeys, quotes, messages, read, times, names, paid }, now) {
  const byId = new Map(journeys.map(item => [item.id, item]));
  const replies = [];
  const live = quotes.filter(item => byId.get(item.journey_id)?.state === 'quotes_ready' && at(item.expires_at) > now && (!item.starts_at || at(item.starts_at) > now));
  for (const item of live) {
    if (now - at(item.created_at) < NEWS_FOR) replies.push({ id: `quote:${item.id}`, kind: 'quote', job: item.journey_id, name: item.expert_name, at: item.created_at });
  }
  const latest = new Map();
  for (const item of messages) {
    const journey = byId.get(item.journey_id), person = `${item.journey_id}:${item.expert_id}`;
    if (!journey || !WAITING.includes(journey.state) || item.id <= (read.find(row => row.journey_id === item.journey_id && row.expert_id === item.expert_id)?.read_id ?? 0) || now - at(item.created_at) >= NEWS_FOR) continue;
    // Once a technician is chosen, the other conversations have ended.
    if (journey.expert_id ? journey.expert_id !== item.expert_id : !live.some(quote => quote.journey_id === item.journey_id && quote.expert_id === item.expert_id)) continue;
    if (!(latest.get(person)?.id > item.id)) latest.set(person, item);
  }
  for (const item of latest.values()) replies.push({ id: messageReply(item.journey_id, item.id), kind: 'message', job: item.journey_id, name: names[item.expert_id], at: item.created_at });
  for (const item of times) {
    const journey = byId.get(item.journey_id);
    if (journey?.expert_id !== item.expert_id) continue;
    if (item.status === 'open' && item.offered_by === 'technician' && journey.state === 'booking_requested' && !journey.starts_at && at(item.starts_at) > now)
      replies.push({ id: `time:${item.id}`, kind: 'time', job: item.journey_id, name: names[item.expert_id], at: item.created_at });
    // The offer keeps the time it was made, so the booking says when it was accepted.
    if (item.status === 'accepted' && item.offered_by === 'customer' && journey.state === 'scheduled' && now - at(journey.updated_at) < AGREED_FOR)
      replies.push({ id: `agreed:${item.id}`, kind: 'agreed', job: item.journey_id, name: names[item.expert_id], at: journey.updated_at });
  }
  // Someone else paid for the booking (docs/PAYER_LINKS.md).
  for (const item of paid ?? []) if (byId.get(item.journey_id)?.state === 'scheduled' && now - at(item.paid_at) < NEWS_FOR)
    replies.push({ id: `paid:${item.id}`, kind: 'paid', job: item.journey_id, name: item.payer_name, at: item.paid_at });
  return {
    // A request that was only just sent has no booking row yet.
    waiting: jobs.some(job => { const journey = byId.get(job.id); return journey ? WAITING.includes(journey.state) && now - at(journey.updated_at) < WATCH_FOR : now - at(job.created_at) < DAY; }),
    replies: replies.filter(item => text(item.name)).sort((a, b) => at(b.at) - at(a.at)),
  };
}

/** Message numbers count up within a job, so the chat can name the same reply. */
export const messageReply = (job, number) => `message:${job}:${number}`;

/**
 * @typedef {{ id: string, kind: 'quote' | 'message' | 'time' | 'agreed' | 'paid', job: string, name: string, at: string }} Reply
 * @returns {{ signed_in: boolean, waiting: boolean, replies: Reply[], state?: string, pay?: boolean }} `state` and `pay` only for a request sent without an account
 */
export function readReplies(value) {
  if (typeof value?.signed_in !== 'boolean' || typeof value.waiting !== 'boolean' || !Array.isArray(value.replies)
    || value.replies.some(item => !text(item?.id) || !REPLY_KINDS.includes(item.kind) || !/^[0-9a-f-]{36}$/i.test(item.job) || !text(item.name) || !Number.isFinite(at(item.at)))) throw new Error('Unsupported replies');
  return value;
}

const LINES = {
  quote: ['sent you a quote', 'See the quote', 'quotes'],
  message: ['sent you a message', 'Read it', 'messages'],
  time: ['suggested a day and time', 'See the time', 'time'],
  agreed: ['accepted your time', 'See your booking', ''],
  paid: ['paid for your booking', 'See your booking', ''],
};
/** What the note says, and where its button goes. @param {Reply} reply */
export function replyNote(reply) {
  const [did, action, place] = LINES[reply.kind];
  return { title: `${reply.name} ${did}`, action, place, href: `/care/journey/${reply.job}${place ? `#${place}` : ''}` };
}

/** How long to wait before asking again. Longer after a while, on a weak signal and after each failure. */
export function nextLook({ minutes, failures, weak }) {
  const seconds = Math.max(minutes < 10 ? 30 : 60, weak ? 120 : 0);
  return Math.min(300, seconds * 2 ** Math.min(failures, 4)) * 1000;
}
