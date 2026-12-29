import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { findReplies, nextLook, readReplies, replyNote } from '../../src/domain/care/replies.mjs';

const now = Date.parse('2027-01-12T03:00:00Z'), ago = minutes => new Date(now - minutes * 60_000).toISOString();
const id = letter => `${letter.repeat(8)}-${letter.repeat(4)}-4${letter.repeat(3)}-8${letter.repeat(3)}-${letter.repeat(12)}`;
const job = id('a'), paint = id('1'), dents = id('2');
const quote = extra => ({ id: id('c'), journey_id: job, expert_id: paint, expert_name: 'Paint Studio', created_at: ago(5), expires_at: ago(-600), starts_at: null, ...extra });
const message = (number, extra) => ({ id: number, journey_id: job, expert_id: paint, created_at: ago(10 - number), ...extra });
const find = extra => findReplies({ jobs: [{ id: job, created_at: ago(60) }], journeys: [{ id: job, state: 'quotes_ready', expert_id: null, starts_at: null, updated_at: ago(5) }], quotes: [], messages: [], read: [], times: [], names: { [paint]: 'Paint Studio', [dents]: 'Dent Works' }, ...extra }, now);
const booked = extra => [{ id: job, state: 'booking_requested', expert_id: paint, starts_at: null, updated_at: ago(5), ...extra }];

test('a quote is a reply while it can still be chosen', () => {
  assert.deepEqual(find({ quotes: [quote()] }).replies, [{ id: `quote:${id('c')}`, kind: 'quote', job, name: 'Paint Studio', at: ago(5) }]);
  for (const over of [quote({ expires_at: ago(1) }), quote({ starts_at: ago(1) }), quote({ created_at: ago(8 * 1440) })]) assert.deepEqual(find({ quotes: [over] }).replies, []);
  assert.deepEqual(find({ quotes: [quote()], journeys: booked() }).replies, [], 'the customer has chosen');
});

test('several unread messages from one technician are one reply, and read ones are none', () => {
  const messages = [message(1), message(2), message(4), message(3, { expert_id: dents })], quotes = [quote({ created_at: ago(8 * 1440) })];
  assert.deepEqual(find({ messages, quotes }).replies.map(item => item.id), [`message:${job}:4`], 'a technician without a quote has no chat');
  assert.deepEqual(find({ messages, quotes, read: [{ journey_id: job, expert_id: paint, read_id: 4 }] }).replies, []);
  assert.deepEqual(find({ messages, journeys: booked({ expert_id: dents }) }).replies.map(item => [item.id, item.name]), [[`message:${job}:3`, 'Dent Works']], 'only the chosen technician');
  assert.deepEqual(find({ messages, journeys: booked({ state: 'cancelled' }) }).replies, []);
});

test('a suggested time and a yes to the customer’s own time are replies', () => {
  const offer = { id: id('e'), journey_id: job, expert_id: paint, offered_by: 'technician', status: 'open', starts_at: ago(-1440), created_at: ago(3) };
  assert.deepEqual(find({ journeys: booked(), times: [offer] }).replies.map(item => item.kind), ['time']);
  assert.deepEqual(find({ journeys: booked(), times: [{ ...offer, offered_by: 'customer' }] }).replies, [], 'their own suggestion');
  const agreed = { ...offer, offered_by: 'customer', status: 'accepted' };
  assert.deepEqual(find({ journeys: booked({ state: 'scheduled', starts_at: ago(-1440) }), times: [agreed] }).replies.map(item => [item.kind, item.at]), [['agreed', ago(5)]]);
  assert.deepEqual(find({ journeys: booked({ state: 'scheduled', starts_at: ago(-1440) }), times: [{ ...agreed, offered_by: 'technician' }] }).replies, [], 'the customer accepted this one');
});

test('open pages stop asking when no technician can answer', () => {
  assert.equal(find({}).waiting, true);
  assert.equal(find({ journeys: [] }).waiting, true, 'just sent');
  assert.equal(findReplies({ jobs: [{ id: job, created_at: ago(3 * 1440) }], journeys: [], quotes: [], messages: [], read: [], times: [], names: {} }, now).waiting, false);
  assert.equal(find({ journeys: booked({ state: 'completed' }) }).waiting, false);
  assert.equal(find({ journeys: booked({ updated_at: ago(40 * 1440) }) }).waiting, false);
});

test('asking slows down after a while, on a weak signal and after failures', () => {
  assert.equal(nextLook({ minutes: 1, failures: 0, weak: false }), 30_000);
  assert.equal(nextLook({ minutes: 20, failures: 0, weak: false }), 60_000);
  assert.equal(nextLook({ minutes: 1, failures: 0, weak: true }), 120_000);
  assert.equal(nextLook({ minutes: 1, failures: 2, weak: false }), 120_000);
  assert.equal(nextLook({ minutes: 1, failures: 50, weak: true }), 300_000);
});

test('the note names the technician and opens the right place', () => {
  const reply = find({ quotes: [quote()] }).replies[0];
  assert.deepEqual(replyNote(reply), { title: 'Paint Studio sent you a quote', action: 'See the quote', place: 'quotes', href: `/care/journey/${job}#quotes` });
  assert.equal(replyNote({ ...reply, kind: 'agreed' }).href, `/care/journey/${job}`);
  assert.throws(() => readReplies({ signed_in: true, waiting: true, replies: [{ ...reply, job: '//elsewhere' }] }));
});

test('the reply sound is small, and the note is on every page', () => {
  assert.ok(statSync('public/sounds/reply.mp3').size < 45_000);
  assert.match(readFileSync('src/app/layout.tsx', 'utf8'), /<ReplyNote \/><Opening \/>/);
});
