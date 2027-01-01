import test from 'node:test';
import assert from 'node:assert/strict';
import { readSettings, readSettingsCommand, SettingsInputError, stillOpen, STOPPED_BY } from '../../src/domain/technician/settings.mjs';
import { createSettingsHandlers, settingsFault } from '../../src/server/technician/settings-http.mjs';
import { finishClosedAccounts } from '../../src/server/technician/closed-accounts.mjs';
import { settings } from '../ui/technician-settings-mock.mjs';

const ME = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', ID = '11111111-1111-4111-8111-111111111111';
const details = { contact_name: 'Sam Example', business_name: 'Synthetic Panel Care', abn: '51 824 753 556', insurer: 'Example Insurance', insurance_policy_number: 'PL-2', insurance_valid_until: '2099-12-31' };
const errorsOf = value => { try { readSettingsCommand(value); } catch (error) { assert.ok(error instanceof SettingsInputError); return error.fieldErrors; } assert.fail('accepted'); };
const nothing = settings().open;

test('only a whole profile is shown', () => {
  assert.equal(readSettings(settings()).business_name, 'Synthetic Panel Care');
  readSettings(settings({ application: null, stopped_by: Object.keys(STOPPED_BY) }));
  for (const wrong of [null, {}, settings({ stopped_by: ['moon'] }), settings({ open: { ...nothing, bookings: -1 } }), settings({ hidden_since: 'soon' }), settings({ change: { status: 'approved' } })])
    assert.throws(() => readSettings(wrong), /could not be verified/);
});

test('what keeps an account open is said in plain words', () => {
  assert.deepEqual(stillOpen(nothing, String), []);
  const all = stillOpen({ bookings: 1, unfinished: 2, unpaid: 1, guarantee_until: '2027-01-08', reserve_cents: 5000 }, String);
  assert.deepEqual(all, ['You have 1 job booked. Finish it, or cancel together with the customer.', '2 jobs are waiting for the customer’s sign-off, or for a problem to be put right.',
    'You’re still to be paid for 1 job. Check your payment details, so the money can reach you.', 'Your last job’s 7-day guarantee runs until 2027-01-08.', 'Skycar still holds your warranty reserve. Contact us to get it back.']);
});

test('changes are read strictly, and contact details stay out of what customers read', () => {
  assert.deepEqual(readSettingsCommand({ action: 'hide' }), { action: 'hide' });
  assert.deepEqual(readSettingsCommand({ action: 'save', description: ' Careful paint repairs. ', phone: null }), { action: 'save', description: 'Careful paint repairs.', phone: null });
  assert.ok(errorsOf({ action: 'save', description: 'Call me on 0400 000 000 for a price.', phone: null }).description);
  assert.ok(errorsOf({ action: 'save', description: 'Careful paint repairs.', phone: 'later' }).phone);
  assert.equal(readSettingsCommand({ action: 'send', kind: 'business', details }).details.abn, '51824753556');
  assert.deepEqual(Object.keys(errorsOf({ action: 'send', kind: 'business', details: { ...details, abn: '123', insurance_valid_until: '2020-01-01' } })).sort(), ['abn', 'insurance_valid_until']);
  const { business_name: _, ...person } = details;
  assert.equal(readSettingsCommand({ action: 'send', kind: 'contractor', details: person }).details.business_name, 'Sam E.');
  errorsOf({ action: 'send', kind: 'business', details: { ...details, travel_km: '500' } }); errorsOf({ action: 'send', kind: null, details }); errorsOf({ action: 'hide', now: true }); errorsOf(null);
});

const call = (handlers, name, body, headers = { 'X-Skycar-Account': ME }) => handlers[name](new Request('https://skycar.example/api', body === undefined ? {} : { method: 'POST', headers: { Origin: 'https://skycar.example', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }));
const handlers = (changes = {}) => {
  const calls = [], note = name => async (...args) => { calls.push([name, ...args]); return { account: ME, data: settings() }; };
  return { calls, api: createSettingsHandlers({ read: note('read'), save: note('save'), changePassword: note('password'), close: note('close'), changes: async () => [], decide: async input => { calls.push(['decide', input]); return { status: input.decision }; }, ...changes }, { onEvent() {} }) };
};

test('the page reads and saves for the account it was opened with', async () => {
  const { api, calls } = handlers(), read = await call(api, 'read');
  assert.equal(read.status, 200); assert.equal(read.headers.get('x-skycar-account'), ME); assert.match(read.headers.get('cache-control'), /no-store/);
  assert.equal((await call(api, 'save', { action: 'hide' })).status, 200); assert.deepEqual(calls.at(-1), ['save', { action: 'hide' }, ME]);
  assert.equal((await call(api, 'save', { action: 'hide' }, {})).status, 400, 'no account named');
  const wrong = await call(api, 'save', { action: 'save', description: 'short', phone: null });
  assert.equal(wrong.status, 400); assert.ok((await wrong.json()).error.fieldErrors.description); assert.equal(calls.length, 2);
});

test('a new password needs the current one, and deleting needs the password and the word', async () => {
  const { api, calls } = handlers(), current = 'the old password', password = 'a brand new password';
  for (const body of [{ action: 'password', password }, { action: 'password', current, password: 'short' }, { action: 'password', current, password: current }, { action: 'password', current, password: 'x'.repeat(73) },
    { action: 'delete', current, confirm: 'yes' }, { action: 'delete', confirm: 'DELETE' }, { action: 'delete', current: '', confirm: 'DELETE' }, { action: 'other' }]) assert.equal((await call(api, 'account', body)).status, 400, JSON.stringify(body));
  assert.equal((await call(api, 'account', { action: 'password', current, password }, {})).status, 400); assert.equal(calls.length, 0);
  assert.equal((await call(api, 'account', { action: 'password', current, password })).status, 200); assert.deepEqual(calls.at(-1), ['password', { current, password }, ME]);
  assert.equal((await call(api, 'account', { action: 'delete', current, confirm: 'DELETE' })).status, 200); assert.deepEqual(calls.at(-1), ['close', { current }, ME]);
  const busy = await call(handlers({ close: async () => { throw settingsFault('ACCOUNT_BUSY'); } }).api, 'account', { action: 'delete', current, confirm: 'DELETE' });
  assert.equal(busy.status, 409);
  assert.equal(settingsFault('relation "secret" does not exist').message, 'Your profile could not be loaded or saved. Please try again.', 'no database words reach the page');
});

test('staff approve only what they checked, and give a reason for a no', async () => {
  const { api, calls } = handlers();
  for (const body of [{ id: ID, decision: 'approved' }, { id: ID, decision: 'approved', checked: true, note: 'Looks good to me' }, { id: ID, decision: 'declined', note: 'no' }, { id: 'x', decision: 'approved', checked: true }]) assert.equal((await call(api, 'decide', body)).status, 400, JSON.stringify(body));
  assert.equal((await call(api, 'decide', { id: ID, decision: 'approved', checked: true })).status, 200); assert.deepEqual(calls.at(-1), ['decide', { id: ID, decision: 'approved', note: null }]);
  await call(api, 'decide', { id: ID, decision: 'declined', note: ' Please send the certificate. ' }); assert.equal(calls.at(-1)[1].note, 'Please send the certificate.');
});

test('a deleted account’s photos go before its sign-in, and anything that fails is tried again', async context => {
  context.mock.method(console, 'error', () => {});
  const log = [], db = broken => ({
    rpc: async (name, args) => { log.push([name, args.p_user]); return name === 'care_closed_technicians_due' ? { data: [{ user_id: ME, photos: [ID] }], error: null } : { error: null }; },
    storage: { from: bucket => ({ remove: async paths => { log.push([bucket, paths.length]); return { error: broken === 'photos' ? {} : null }; } }) },
    auth: { admin: { deleteUser: async (id, soft) => { log.push(['sign-in', id, soft]); return { error: broken === 'sign-in' ? { code: 'other' } : broken === 'gone' ? { code: 'user_not_found' } : null }; } } },
  });
  assert.equal(await finishClosedAccounts(db(), ME), 1);
  assert.deepEqual(log, [['care_closed_technicians_due', ME], ['private-media', 1], ['sign-in', ME, true], ['care_closed_technician_done', ME]]);
  assert.equal(await finishClosedAccounts(db('gone')), 1, 'already removed counts as done');
  for (const broken of ['photos', 'sign-in']) { log.length = 0; assert.equal(await finishClosedAccounts(db(broken)), 0); assert.ok(!log.some(([name]) => name === 'care_closed_technician_done'), broken); }
  assert.equal(await finishClosedAccounts({ rpc: async () => { throw new Error('down'); } }), 0);
});
