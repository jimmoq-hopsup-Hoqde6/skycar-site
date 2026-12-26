import test from 'node:test';
import assert from 'node:assert/strict';
import { PRICE_REASONS, estimateDecision, farAboveLimitCents, isFarAbove, missingReason, readJobEstimate, suggestedPriceCents } from '../../src/domain/quoting/job-estimate.mjs';
import { previewEstimate } from '../../src/domain/quoting/estimate.ts';
import { readSavedEstimate, saveEstimateDecision, saveJobEstimate, saveOnsitePrice } from '../../src/server/quoting/job-estimates.mjs';
import { readTechnicianCommand } from '../../src/domain/technician/commands.mjs';
import { readTechnicianDetail } from '../../src/domain/technician/inbox.mjs';
import { guestHandler } from '../../src/server/care/guest-http.mjs';

const areas = [{ panel: 'left-guard', parts: ['left-guard'], damage: 'dent', photos: 1 }];
const id = '11111111-1111-4111-8111-111111111111';
const complete = { status: 'estimated', source: 'service', low_cents: 54500, high_cents: 63600, lines: [{ label: 'Left front guard', low_cents: 54500, high_cents: 63600, note: null }] };
const partial = { ...complete, status: 'needs_review' };
function database({ data = null, error = null } = {}) {
  const writes = [];
  return { writes, from: table => ({
    upsert: async (row, options) => { writes.push({ table, row, options }); return { error }; },
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error }) }) }),
  }) };
}
const quiet = async (t, run) => { t.mock.method(console, 'error', () => {}); return run(); };

test('a price inside the range confirms the estimate and one outside changes it', () => {
  assert.equal(suggestedPriceCents(complete), 59100);
  assert.equal(estimateDecision(complete, suggestedPriceCents(complete)), 'confirmed');
  assert.equal(estimateDecision(complete, 54500), 'confirmed');
  assert.equal(estimateDecision(complete, 54499), 'changed');
  assert.equal(estimateDecision(complete, 63601), 'changed');
});

test('a price far above the estimate can be sent, with a fuller reason', () => {
  assert.equal(farAboveLimitCents(complete), 79500);
  assert.equal(isFarAbove(complete, 79500), false);
  assert.equal(isFarAbove(complete, 79501), true);
  assert.equal(missingReason(complete, 60000, undefined), null);
  assert.equal(missingReason(complete, 79500, undefined), 'ESTIMATE_REASON_REQUIRED');
  assert.equal(missingReason(complete, 79500, 'Rusty'), null);
  assert.equal(missingReason(complete, 79501, 'Rusty'), 'ESTIMATE_REASON_TOO_SHORT');
  assert.equal(missingReason(complete, 500000, 'The dent runs into the door and the sill.'), null);
  assert.equal(missingReason(complete, 1000, 'Rusty'), null);
  for (const estimate of [partial, null]) assert.equal(missingReason(estimate, 9000000, undefined), null);
});

test('a partial or missing estimate suggests nothing and asks for no reason', () => {
  for (const estimate of [partial, null]) {
    assert.equal(suggestedPriceCents(estimate), null);
    assert.equal(estimateDecision(estimate, 1), null);
  }
});

test('the technician sees only the figures, and a damaged record is refused', () => {
  assert.deepEqual(Object.keys(readJobEstimate(previewEstimate({ areas }))), ['status', 'source', 'low_cents', 'high_cents', 'lines']);
  for (const bad of [null, {}, { ...complete, low_cents: 70000 }, { ...complete, high_cents: null }, { ...complete, lines: [] }]) assert.throws(() => readJobEstimate(bad));
});

test('the estimate saved with a job is priced on the server from the selected damage', async () => {
  const db = database();
  await saveJobEstimate({ db, requestId: id, areas, requestEstimate: async input => previewEstimate(input) });
  assert.equal(db.writes[0].table, 'care_request_estimates');
  assert.equal(db.writes[0].row.request_id, id);
  assert.equal(db.writes[0].row.estimate.basis, 'technician');
  assert.equal(db.writes[0].options.ignoreDuplicates, true);
});

test('bad damage details, a broken quoting service or a database error never throw', async t => quiet(t, async () => {
  const db = database();
  await saveJobEstimate({ db, requestId: id, areas: [{ panel: 'spoiler' }], requestEstimate: async () => assert.fail('must not price') });
  await saveJobEstimate({ db, requestId: id, areas, requestEstimate: async () => { throw new Error('down'); } });
  assert.equal(db.writes.length, 1);
  assert.deepEqual(db.writes[0].row, { request_id: id, areas, estimate: null });
  assert.equal(await readSavedEstimate(database({ data: { estimate: null } }), id), null);
  assert.equal(await readSavedEstimate(database({ error: { code: '42P01' } }), id), null);
  assert.equal(await readSavedEstimate(database({ data: { estimate: { nonsense: true } } }), id), null);
}));

test('the answer is saved with its reason only when the price changed', async () => {
  const db = database();
  assert.equal(await saveEstimateDecision({ db, quoteId: id, estimate: complete, priceCents: 60000, reason: 'not needed' }), true);
  assert.equal(await saveEstimateDecision({ db, quoteId: id, estimate: complete, priceCents: 90000, reason: 'Deeper dent', reasonCode: 'more_damage' }), true);
  assert.deepEqual(db.writes.map(({ row }) => [row.decision, row.reason, row.reason_code]), [['confirmed', null, null], ['changed', 'Deeper dent', 'more_damage']]);
  assert.equal(await saveEstimateDecision({ db: database({ error: {} }), quoteId: id, estimate: complete, priceCents: 60000 }), false);
  const none = database();
  assert.equal(await saveEstimateDecision({ db: none, quoteId: id, estimate: null, priceCents: 60000 }), true);
  assert.equal(none.writes.length, 0);
});

test('a quote may carry a reason, but not an empty or oversized one', () => {
  const payload = { scope_summary: 'Repair and paint the guard', total_price_cents: 90000, expires_at: '2026-12-24T00:00:00Z', starts_at: '2026-12-25T00:00:00Z', ends_at: '2026-12-25T02:00:00Z' };
  const read = reason => readTechnicianCommand({ action: 'quote', payload: { ...payload, estimate_reason: reason } });
  assert.equal(read('Deeper dent').payload.estimate_reason, 'Deeper dent');
  const coded = code => readTechnicianCommand({ action: 'quote', payload: { ...payload, estimate_reason: 'Deeper dent', estimate_reason_code: code } });
  for (const code of Object.keys(PRICE_REASONS)) assert.doesNotThrow(() => coded(code));
  for (const code of ['rust', 'toString', '', null]) assert.throws(() => coded(code));
  assert.throws(() => readTechnicianCommand({ action: 'quote', payload: { ...payload, estimate_reason_code: 'other' } }));
  for (const reason of ['', '    a   ', 'x'.repeat(501), 5, null]) assert.throws(() => read(reason));
});

test('job details accept an estimate, no estimate, and refuse a malformed one', () => {
  const profile = { expert_id: id, business_name: 'Studio', description: 'Repairs', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2027-01-01' };
  const job = { id, kind: 'guest', vehicle: 'Test car', service: 'repair', description: 'Dent', postcode: '5000', state: 'review', access: 'invited', created_at: '2026-12-23T00:00:00Z', appointment: null, contact: null, photos: [] };
  assert.doesNotThrow(() => readTechnicianDetail({ profile, job, estimate: complete }, id));
  assert.doesNotThrow(() => readTechnicianDetail({ profile, job, estimate: null }, id));
  assert.throws(() => readTechnicianDetail({ profile, job, estimate: {} }, id));
});

test('selected damage travels beside the request and never enters the saved request details', async () => {
  let seen;
  const handle = guestHandler({ enabled: () => true, save: async (key, payload, request, photos, estimateAreas) => { seen = { payload, estimateAreas }; return { id, stage: 'request_received', created_at: '2026-12-23T00:00:00Z' }; } });
  const details = { name: 'Test Person', email: 'test@example.com', phone: '00000000', suburb: 'Adelaide', postcode: '5000', vehicle: 'Test car', service: 'repair', description: 'Dented guard panel', preferred_window: 'flexible', consent: true };
  const response = await handle(new Request('http://localhost:3000/api/v1/care/guest-requests', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', 'idempotency-key': id }, body: JSON.stringify({ ...details, estimate_areas: areas }) }));
  assert.equal(response.status, 201);
  assert.deepEqual(seen.estimateAreas, areas);
  assert.equal('estimate_areas' in seen.payload, false);
});

test('completing work may carry what the job was worth on site, and nothing else', async () => {
  const onsite = { price_cents: 70000, reason_code: 'more_damage', reason: ' Rust under the paint ' };
  const read = value => readTechnicianCommand({ action: 'complete', payload: { onsite: value } });
  assert.deepEqual(read(onsite).payload.onsite, onsite);
  for (const bad of [null, {}, { ...onsite, price_cents: 0 }, { ...onsite, price_cents: 1.5 }, { ...onsite, reason_code: 'rust' }, { ...onsite, reason: 'x' }, { ...onsite, pay: 1 }]) assert.throws(() => read(bad));
  assert.throws(() => readTechnicianCommand({ action: 'complete', payload: { onsite, evidence: [] } }));
  assert.throws(() => readTechnicianCommand({ action: 'start', payload: { onsite } }));
  const db = database();
  assert.equal(await saveOnsitePrice({ db, journeyId: id, onsite }), true);
  assert.deepEqual(db.writes[0].row, { journey_id: id, ...onsite, reason: 'Rust under the paint' });
  assert.equal(await saveOnsitePrice({ db: database({ error: {} }), journeyId: id, onsite }), false);
});
