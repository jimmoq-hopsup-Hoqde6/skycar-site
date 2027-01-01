import test from 'node:test';
import assert from 'node:assert/strict';
import { personalDetails, personalDetailsAcross } from '../../src/domain/care/personal-details.mjs';
import { readMessageCommand, readMessagesView, technicianContact } from '../../src/domain/care/messages.mjs';
import { readTechnicianInbox } from '../../src/domain/technician/inbox.mjs';
import { renderJourneyEmail } from '../../src/server/notifications/templates.mjs';
import { sendMessageEmails } from '../../src/server/notifications/message-emails.mjs';

const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

test('personal details are found, also when they are disguised', () => {
  const found = {
    phone: ['Call me on 0400 000 000', '0400000000', '04-00-000-000', '0400.000.000', '0400/000/000', '+61 400 000 000', '(08) 8000 0000', '8000 0000', '61400000000', '1300 000 000',
      'zero four zero zero one two three four five six', 'oh four double zero 123 456', 'O4OO 123 456', '０４００ ０００ ０００', '0\u200b400 000 000', '0️⃣4️⃣0️⃣0️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣', '0 4 0 0 1 2 3 4 5 6', '0400\n123\n456', 'at 9:30 call 0400 123 456', '04/12 34/56 78', '04/12 345 678', '04 12 03 04 05', '81 23 45 67',
      // Marcel got one of these through on 1 January 2027: a digit glued to "double".
      'Here is my number 0 four 0 zero double1 2 double3', '0four00 double1 2double3 4', 'zerofourzerozero123456', 'double0 double1 double2 double3', 'oh four hundred, twelve thirty four fifty six', 'zero forty one twenty two thirty three five six',
      'oh for double oh won to three for five six', 'null vier null null eins zwei drei vier fünf sechs', '0400 then 123 and 456', 'four double oh one two three four five six', 'zero-four-zero-zero-1-2-3-four-5-6'],
    email: ['sam@example.com', 'sam @ example . com', 'sam at gmail dot com', 'sam (at) example (dot) com', 'sam[at]example[dot]com[dot]au', 'sam at gmail.com', 'sam@gmail', 'my gmail is samexample', 'SAM@EXAMPLE.COM.AU'],
    link: ['https://example.test/me', 'see www.example', 'look at example.com.au'],
    social: ['find me on Instagram', 'whats app me', 'I’m @samexample'],
    bank: ['My BSB is 000-000', 'use PayID instead', 'here are my bank details'],
    address: ['Come to 12 Example Street', '3/14 Old Port Rd please', '8 Example Close', '12a St Example Avenue'],
  };
  for (const [kind, texts] of Object.entries(found)) for (const text of texts) assert.equal(personalDetails(text), kind, text);
});

test('ordinary messages about a job get through', () => {
  for (const text of ['Is 9:30 am ok, or 10:30, 11:30 or 12:30?', 'See you on 28/12/2026 at 10:30', '2026-12-28 10:30 works', '28.12.2026 10:30', 'The extra door is $650, not $1,250.00', 'It took 2 hours, 3 at most', 'One of the two doors has three scratches',
    'Park on the driveway, the gate code is 4821', 'There are 2 cars on the road', 'It’s a 20 minute drive', 'About 15 metres down the street', 'Meet me at the front', 'I’ll be there at 5.', 'Oh, 4 more minutes', 'Mazda CX-5 2022, 85000 km', 'I live near the st with 2 trees', 'Paint code 41W. 2 coats', 'Can you come at 8 or 9?', 'My outlook on this is good', 'Thanks!👍',
    '29/12 30/12 31/12', '02/01 03/01 04/01 at 9', 'Wed 30/12 or Thu 31/12, 9:00 to 11:00', '0900-1100 or 1300-1500', 'Between 0800 and 1000 on 05 01 2027', 'next week 28 29 30 31', '28-30 Dec or 4-6 Jan 2027', 'Tuesday the fifth at two',
    '0830 to 1030 or 1 to 3', 'Two doors, one bumper and three wheels for 2 hours', 'Free at 8 to 10 for two, or 1 to 3 for one', 'It costs one hundred and twenty for two', '04/12 and 05/12 and 06', 'I have two cars, one from 2012 and one from 2020', 'double park on the left, number 4'])
    assert.equal(personalDetails(text), null, text);
});

test('a number split over several messages is found', () => {
  assert.equal(personalDetailsAcross(['0400', '123'], '456'), 'phone');
  assert.equal(personalDetailsAcross(['my number is 0400 123'], '456'), 'phone');
  assert.equal(personalDetailsAcross(['zero four zero zero'], 'one two three four five six'), 'phone');
  assert.equal(personalDetailsAcross(['0 four 0 zero'], 'double1 2 double3 4'), 'phone');
  assert.equal(personalDetailsAcross(['See you at 10'], '2 cars are there'), null);
  assert.equal(personalDetailsAcross(['0400', 'ok'], '123 456'), null);
  assert.equal(personalDetailsAcross([], '4821'), null);
});

test('chat commands and answers are checked', () => {
  assert.deepEqual(readMessageCommand({ action: 'send', id, body: '  Hello\r\nthere ' }), { action: 'send', id, body: 'Hello\nthere' });
  assert.deepEqual(readMessageCommand({ action: 'read', up_to: 4 }), { action: 'read', up_to: 4 });
  for (const value of [null, {}, { action: 'send', id, body: ' ' }, { action: 'send', id, body: 'x'.repeat(1001) }, { action: 'send', id: '1', body: 'x' }, { action: 'send', id, body: 'x', sender: 'technician' }, { action: 'read', up_to: 0 }]) assert.throws(() => readMessageCommand(value));
  const view = { enabled: true, open: true, unread: 1, messages: [{ id: 1, sender: 'customer', body: 'Hi', created_at: '2026-12-28T00:00:00Z' }] };
  assert.equal(readMessagesView(view), view);
  assert.throws(() => readMessagesView({ ...view, messages: [{ ...view.messages[0], sender: 'staff' }] }));
  const profile = { expert_id: id, business_name: 'Studio', description: 'Repairs', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' };
  assert.ok(readTechnicianInbox({ profile, jobs: [], has_more: false, new_messages: [id] }));
  assert.throws(() => readTechnicianInbox({ profile, jobs: [], has_more: false, new_messages: ['x'] }));
});

test('the technician sees the first name, the phone number only while the chat is off, and no address once the job is signed off', () => {
  const contact = { name: 'Sam Example', phone: '0400 000 000', address: '14 Example Street', suburb: 'Norwood', postcode: '5067' };
  assert.deepEqual(technicianContact(contact, false), { ...contact, name: 'Sam' });
  assert.deepEqual(technicianContact(contact, true), { name: 'Sam', address: '14 Example Street', suburb: 'Norwood', postcode: '5067' });
  for (const chat of [true, false]) assert.deepEqual(technicianContact(contact, chat, true), { name: 'Sam', suburb: 'Norwood', postcode: '5067' });
  assert.equal(technicianContact(null, true), null);
});

test('the email says a message is waiting, opens the chat, and is finished with its outcome', async () => {
  const email = renderJourneyEmail({ kind: 'new_message_technician', journeyId: id, service: '', startsAt: null, endsAt: null }, { baseUrl: 'https://skycar.test' });
  assert.match(email.text, new RegExp(`https://skycar.test/technician/jobs/${id}#messages`));
  const calls = [], sent = [];
  const row = { journey_id: id, expert_id: id, reader: 'customer', first_id: 3, last_id: 5, email: 'owner@chat.test' };
  const db = { rpc: async (name, args) => { calls.push([name, args]); return { data: name.endsWith('claim') ? [row] : null, error: null }; } };
  const summary = await sendMessageEmails({ db, baseUrl: 'https://skycar.test', send: async message => { sent.push(message); return { outcome: 'sent' }; } });
  assert.deepEqual(summary, { claimed: 1, sent: 1 });
  assert.equal(sent[0].idempotencyKey, `skycar-message-${id}-customer-3`);
  assert.match(sent[0].text, new RegExp(`/care/journey/${id}#messages`));
  assert.deepEqual(calls[1], ['care_message_email_finish', { p_journey: id, p_expert: id, p_reader: 'customer', p_last_id: 5, p_outcome: 'sent' }]);
});
