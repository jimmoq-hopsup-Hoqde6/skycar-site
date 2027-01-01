import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { insurerInvoiceView, readInsurerDetails, readPriceSplit, shareCents, splitLeft } from '../../src/domain/care/insurer-invoice.mjs';
import { insurerInvoicePdf } from '../../src/server/care/insurer-invoice-pdf.mjs';
import { renderInsurerEmail } from '../../src/server/care/insurer-invoice-email.mjs';
import { jpegSize } from '../../src/server/care/pdf.mjs';
import { createResendSender } from '../../src/server/notifications/email-sender.mjs';

// 51 824 753 556 is the ATO's published example ABN. Everything else is made up.
const document = { seller: 'Example Pty Ltd', abn: '51 824 753 556', gst: true, buyer: 'Pat Example', vehicle: 'Toyota Corolla 2020', service: 'repair', completed_at: '2026-12-22T23:00:00Z',
  lines: [{ source: 'booking', description: 'Repair: Right front guard.', amount_cents: 75900 }, { source: 'extra-1', description: 'Dent under the bumper', amount_cents: 32650 }],
  discount_cents: 2000, total_cents: 106550, gst_cents: 9686, voucher_cents: 10000, card_cents: 96550 };
const invoice = { number: 1001, kind: 'invoice', issued_at: '2026-12-22T23:05:00Z', journey_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', document };
const split = [{ source: 'booking', work: 'Repaint the guard', labour_cents: 35000, paint_cents: 15001, parts_cents: 0 }, { source: 'booking', work: 'New guard liner', labour_cents: 4999, paint_cents: 0, parts_cents: 5000 },
  { source: 'extra-1', work: 'Push out the dent', labour_cents: 25810, paint_cents: 0, parts_cents: 0 }];
const input = { invoice, claim_number: 'CLM-42', registration: 'EXAMPLE', split, split_at: '2026-12-23T01:00:00Z', split_version: 2, repairer: { name: 'Example Repairs', abn: '51824753556' }, damage: ['Right front guard (dent)'] };
const cents = text => text === '-' ? 0 : Math.round(Number(text.replace(/[$,]/g, '')) * 100);
// The smallest header jpegSize accepts: 40 x 30 pixels, in colour.
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 30, 0, 40, 3]), Buffer.alloc(20)]);

test('shared amounts always add up to the cent', () => {
  for (const [total, weights] of [[75900, [35000, 15001, 0, 4999]], [1, [1, 1, 1]], [100, [1, 1, 1]], [99999999, [3, 7, 11]]]) {
    const shares = shareCents(total, weights);
    assert.equal(shares.reduce((a, b) => a + b, 0), total);
    weights.forEach((weight, index) => { if (!weight) assert.equal(shares[index], 0); });
  }
});

test('the split adds up to the invoice it explains, line by line', () => {
  const view = insurerInvoiceView(input);
  for (const row of view.rows) assert.equal(row.amounts.slice(0, 3).reduce((sum, amount) => sum + cents(amount), 0), cents(row.amounts[3]));
  assert.equal(cents(view.rows[0].amounts[3]) + cents(view.rows[1].amounts[3]), 75900);
  assert.equal(cents(view.rows[2].amounts[3]), 32650);
  const text = JSON.stringify(view);
  for (const part of ['Explains tax invoice', '1001, issued 23 December 2026', 'CLM-42', 'EXAMPLE', 'Example Repairs, ABN 51 824 753 556', 'Right front guard (dent)', '-$20.00', '$1,065.50', '$96.86', 'version 2', 'isn’t another bill or another tax invoice', 'service fee and GST', 'were entered by the customer']) assert.ok(text.includes(part), part);
});

test('without a split it shows one price for each line, and never mentions GST for an unregistered seller', () => {
  const view = insurerInvoiceView({ ...input, split: null, split_at: null, split_version: 0, claim_number: null, registration: null });
  assert.deepEqual(view.rows, [{ work: 'Repair: Right front guard.', amounts: ['$759.00'] }, { work: 'Extra work: Dent under the bumper', amounts: ['$326.50'] }]);
  assert.doesNotMatch(JSON.stringify(view), /entered by the customer|split the price/);
  assert.doesNotMatch(JSON.stringify(insurerInvoiceView({ ...input, invoice: { ...invoice, document: { ...document, gst: false, gst_cents: null } } })), /gst|tax/i);
});

test('a split for work that is not on the invoice, or a line without one, is never printed', () => {
  assert.throws(() => insurerInvoiceView({ ...input, split: [...split, { ...split[0], source: 'other' }] }));
  assert.throws(() => insurerInvoiceView({ ...input, split: split.slice(0, 2) }));
});

test('claim details and splits are checked', () => {
  assert.deepEqual(readInsurerDetails({ claim_number: ' ab  12/3 ', registration: 'abc 123' }), { claim_number: 'ab 12/3', registration: 'ABC 123' });
  assert.deepEqual(readInsurerDetails({ claim_number: '', registration: ' ' }), { claim_number: null, registration: null });
  for (const bad of [null, {}, { claim_number: '<b>', registration: '' }, { claim_number: 'x'.repeat(41), registration: '' }]) assert.throws(() => readInsurerDetails(bad));
  assert.equal(readPriceSplit([{ ...split[0], work: '  Two   words ' }])[0].work, 'Two words');
  for (const bad of [[], [{ ...split[0], labour_cents: -1 }], [{ ...split[0], labour_cents: 1.5 }], [{ ...split[0], note: 'x' }], [{ ...split[0], work: 'x' }]]) assert.throws(() => readPriceSplit(bad));
  assert.equal(splitLeft({ source: 'booking', description: '', technician_price_cents: 60000 }, split), 0);
});

test('the PDF carries the photos, and its table of contents points at the right places', () => {
  assert.deepEqual(jpegSize(jpeg), { width: 40, height: 30, colours: 3 });
  assert.equal(jpegSize(Buffer.from('not a photo at all')), null);
  const file = insurerInvoicePdf(input, [{ title: 'Before', photos: [jpeg, jpeg, jpeg] }, { title: 'After', photos: [jpeg, Buffer.from('not a photo at all')] }]).toString('latin1');
  assert.equal(file.match(/\/Subtype \/Image/g).length, 4);
  const xref = Number(/startxref\n(\d+)/.exec(file)[1]);
  [...file.slice(xref).matchAll(/^(\d{10}) 00000 n /gm)].forEach(([, at], index) => assert.ok(file.startsWith(`${index + 1} 0 obj`, Number(at))));
  assert.doesNotMatch(insurerInvoicePdf(input, []).toString('latin1'), /Subtype \/Image/);
});

test('the email names the claim, answers go to the customer, and both papers are attached', async () => {
  let sent;
  const send = createResendSender({ apiKey: 're_test_1234567890', from: 'Skycar <info@skycar.au>', replyTo: 'info@skycar.au', fetchImpl: async (_url, init) => { sent = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ id: 'm1' }) }; } });
  await send({ to: 'claims@example.com', ...renderInsurerEmail({ input, groups: [{ title: 'After', photos: [jpeg] }], replyTo: 'pat@example.com', baseUrl: 'https://skycar.au' }), idempotencyKey: 'k' });
  assert.equal(sent.reply_to, 'pat@example.com');
  assert.equal(sent.subject, 'Claim CLM-42: Skycar repair invoice 1001');
  assert.deepEqual(sent.attachments.map(item => item.filename), ['Skycar-itemised-repair-invoice-1001.pdf', 'Skycar-tax-invoice-1001.pdf']);
  assert.match(sent.text, /Pat Example asked us.*\$1,065\.50 in full[\s\S]*with before and after photos[\s\S]*pat@example\.com/);
  assert.doesNotMatch(sent.html + sent.text, /care\/journey/, 'whoever gets it can’t open the booking');
  const other = createResendSender({ apiKey: 're_test_1234567890', from: 'Skycar <info@skycar.au>', replyTo: 'info@skycar.au', fetchImpl: async (_url, init) => { sent = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({}) }; } });
  await other({ to: 'a@example.com', subject: 's', text: 't', html: 'h', idempotencyKey: 'k' });
  assert.equal(sent.reply_to, 'info@skycar.au');
});

test('only the customer sends, and a technician is never shown the claim or who it goes to', () => {
  const server = readFileSync('src/server/care/insurer-invoice.ts', 'utf8');
  const technician = server.slice(server.indexOf('export async function splitRequest'), server.indexOf('export async function saveSplit'));
  assert.doesNotMatch(technician.slice(technician.indexOf('{')), /claim_number|registration|sends/);
  assert.match(server, /if \(access\.admin\) throw new JourneyError\('FORBIDDEN'\)/);
});
