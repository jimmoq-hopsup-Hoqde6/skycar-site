import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { calendarFile, carStatus, dueItems, dueText, latestReading, validateCarCommand } from '../../src/domain/garage/car-page.mjs';
import { createGarageCarHandler, garageCarPage } from '../../src/server/garage/car-page.mjs';

const today = '2026-12-26';
const entry = more => ({ id: randomUUID(), kind: 'odometer', on_date: today, km: null, body: null, done_at: null, ...more });

test('the newest reading wins by its own date, and a logged service counts', () => {
  const entries = [entry({ km: 70000, on_date: '2026-01-01' }), entry({ kind: 'service', km: 78420, on_date: '2026-12-01' }), entry({ kind: 'service', km: null }), entry({ kind: 'note', body: 'x', on_date: null })];
  assert.equal(latestReading(entries).km, 78420);
  assert.equal(latestReading([]), null);
});

test('what is due is worked out from dates and kilometres', () => {
  const details = { rego_expires_on: '2026-12-20', service_due_on: '2027-03-01', service_due_km: 84000, insurance_renews_on: null };
  const items = dueItems(details, [entry({ km: 78420 }), entry({ kind: 'reminder', body: 'Tyres', on_date: '2027-01-05' }), entry({ kind: 'reminder', body: 'Done', on_date: today, done_at: 'x' })], today);
  assert.deepEqual(items.map(item => [item.label, item.overdue, item.soon]), [['Registration', true, true], ['Tyres', false, true], ['Next service', false, false]]);
  assert.equal(items[2].kmLeft, 5580);
  assert.deepEqual(items.map(dueText), ['6 days overdue', 'In 10 days', 'In 65 days']);
  assert.equal(carStatus(items).title, '1 thing is overdue');
  assert.equal(dueItems({ service_due_km: 84000 }, [], today).length, 0, 'kilometres mean nothing without a reading');
  const past = dueItems({ service_due_km: 78000, service_due_on: '2027-03-01' }, [entry({ km: 78420 })], today)[0];
  assert.equal(past.overdue, true); assert.equal(dueText(past), '420 km overdue');
});

test('a car with no dates is never called all good', () => {
  assert.equal(carStatus(dueItems(null, [], today)).tone, 'empty');
  assert.equal(carStatus(dueItems({ rego_expires_on: '2027-12-12' }, [], today)).tone, 'good');
  assert.equal(carStatus(dueItems({ rego_expires_on: '2027-01-10' }, [], today)).tone, 'soon');
});

test('changes are checked before they are saved', () => {
  assert.deepEqual(validateCarCommand({ command: 'details', payload: { vin: ' wbaju71090l320123 ', fuel: null } }).payload, { vin: 'WBAJU71090L320123', fuel: null });
  assert.deepEqual(validateCarCommand({ command: 'note', payload: { body: ' Hi ' } }).payload, { body: 'Hi' });
  for (const bad of [null, {}, { command: 'toString', payload: {} }, { command: 'note', payload: {} }, { command: 'note', payload: { body: null } }, { command: 'details', payload: { fuel: 'toString' } }, { command: 'details', payload: { rego_expires_on: '2027-02-30' } },
    { command: 'odometer', payload: { km: 5, on_date: '2099-01-01' } }, { command: 'odometer', payload: { km: '5', on_date: today } }, { command: 'note', payload: { body: 'x', owner_id: 'y' } }]) assert.throws(() => validateCarCommand(bad), { code: 'VALIDATION_FAILED' }, JSON.stringify(bad));
});

test('the calendar file is one all-day event, and its title cannot add lines', () => {
  const file = calendarFile('BMW, X5\r\nATTENDEE:x', '2026-12-31', 'id');
  assert.match(file, /DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101/);
  assert.match(file, /SUMMARY:BMW\\, X5 ATTENDEE:x\r\n/);
});

// A stand-in for the database and file storage, just deep enough for the server's own decisions.
function world({ archived = false, row = null, uploadFails = false, saveError = null } = {}) {
  const userId = randomUUID(), vehicle = { id: randomUUID(), archived_at: archived ? 'x' : null }, calls = [];
  const query = data => { const q = { select: () => q, eq: () => q, in: () => q, maybeSingle: async () => ({ data, error: null }) }; return q; };
  const bucket = { upload: async path => { calls.push(['upload', path]); return { error: uploadFails ? { message: 'x' } : null }; }, remove: async paths => { calls.push(['remove', ...paths]); return { error: null }; }, download: async path => { calls.push(['download', path]); return { data: new Blob(['x'.repeat(row?.size_bytes ?? 0)]), error: null }; } };
  const client = { from: () => query(row), storage: { from: () => bucket }, rpc: async (name, args) => { calls.push([name, args]); return { data: null, error: name === 'garage_save_vehicle_document' && saveError ? { message: saveError } : null }; } };
  const repository = garageCarPage({ client, userId, vehicles: { get: async () => vehicle, history: async () => ({ items: [], nextCursor: null }) }, trusted: () => client });
  const handle = createGarageCarHandler(async () => ({ repository, userId }));
  const request = (method, body, headers = {}) => new Request('https://skycar.test/x', { method, body, headers: { Origin: 'https://skycar.test', 'Idempotency-Key': randomUUID(), 'X-Skycar-Account': userId, ...headers } });
  return { userId, vehicle, calls, handle, request };
}
const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(200, 32)]);

test('a document is stored privately under its owner, with its own name', async () => {
  const w = world();
  const response = await w.handle(w.request('POST', pdf, { 'Content-Type': 'application/pdf', 'X-File-Name': encodeURIComponent('Rechnung – März.pdf') }), 'document', w.vehicle.id);
  assert.equal(response.status, 200);
  assert.ok(w.calls[0][1].startsWith(`${w.userId}/vehicles/${w.vehicle.id}/`) && w.calls[0][1].endsWith('/document.pdf'));
  assert.equal(w.calls[1][1].p_label, 'Rechnung – März.pdf');
  for (const [body, type, code] of [[Buffer.from('<html>'.repeat(40)), 'application/pdf', 'INVALID_IMAGE'], [pdf, 'text/html', 'UNSUPPORTED_MEDIA_TYPE'], [pdf, 'image/png', 'INVALID_IMAGE']]) {
    const refused = await w.handle(w.request('POST', body, { 'Content-Type': type }), 'document', w.vehicle.id);
    assert.equal((await refused.json()).error.code, code);
  }
  assert.equal(w.calls.length, 2, 'nothing else reached storage');
});

test('a refused document does not leave its file behind, an unclear failure keeps it for the retry', async () => {
  const send = async w => { const r = await w.handle(w.request('POST', pdf, { 'Content-Type': 'application/pdf' }), 'document', w.vehicle.id); return [r.status, w.calls.some(([name]) => name === 'remove')]; };
  assert.deepEqual(await send(world({ saveError: 'TOO_MANY' })), [409, true]);
  assert.deepEqual(await send(world({ saveError: 'connection lost' })), [503, false]);
  const archived = world({ archived: true });
  assert.deepEqual(await send(archived), [409, false]); assert.equal(archived.calls.length, 0);
});

test('changes need the right account and must come from Skycar', async () => {
  const w = world(), body = JSON.stringify({ command: 'note', payload: { body: 'x' } }), json = { 'Content-Type': 'application/json' };
  assert.equal((await w.handle(w.request('POST', body, json), 'change', w.vehicle.id)).status, 200);
  assert.equal((await w.handle(w.request('POST', body, { ...json, 'X-Skycar-Account': randomUUID() }), 'change', w.vehicle.id)).status, 409);
  assert.equal((await w.handle(w.request('POST', body, { ...json, Origin: 'https://evil.test' }), 'change', w.vehicle.id)).status, 403);
  assert.equal((await w.handle(w.request('DELETE', undefined, { Origin: 'https://evil.test' }), 'remove', w.vehicle.id, randomUUID())).status, 403);
  assert.equal(w.calls.length, 1);
});

test('files open and delete from the place their record names', async () => {
  const id = randomUUID(), row = { id, purpose: 'vehicle_document', mime_type: 'application/pdf', size_bytes: 9, label: 'a"b\r\n.pdf' };
  const w = world({ row }), opened = await w.handle(w.request('GET'), 'open', w.vehicle.id, id);
  assert.equal(opened.status, 200); assert.equal(opened.headers.get('content-type'), 'application/pdf');
  assert.equal(opened.headers.get('content-disposition'), "inline; filename*=UTF-8''a%22b%0D%0A.pdf"); assert.equal(opened.headers.get('cache-control'), 'private, no-store');
  assert.equal((await w.handle(w.request('DELETE'), 'remove', w.vehicle.id, id)).status, 200);
  const path = `${w.userId}/vehicles/${w.vehicle.id}/${id}/document.pdf`;
  assert.deepEqual(w.calls.map(call => call.slice(0, 2)).slice(0, 2), [['download', path], ['remove', path]]);
  assert.equal(w.calls[2][0], 'garage_remove_vehicle_file');
  assert.equal((await world().handle(w.request('GET'), 'open', w.vehicle.id, id)).status, 404);
});
