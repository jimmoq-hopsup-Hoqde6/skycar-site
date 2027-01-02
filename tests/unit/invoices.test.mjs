import test from 'node:test';
import assert from 'node:assert/strict';
import { invoiceFileName, invoiceView, readInvoiceSettings } from '../../src/domain/care/invoice.mjs';
import { invoicePdf } from '../../src/server/care/invoice-pdf.mjs';
import { dispatchInvoiceEmails } from '../../src/server/care/invoice-emails.mjs';
import { createResendSender } from '../../src/server/notifications/email-sender.mjs';

// 51 824 753 556 is the ATO's published example ABN.
const settings = { INVOICES: 'on', SKYCAR_GST_REGISTERED: 'yes', SKYCAR_LEGAL_NAME: 'Example Pty Ltd', SKYCAR_ABN: '51824753556' };
const document = { seller: 'Example Pty Ltd', abn: '51 824 753 556', gst: true, buyer: 'Trần Đức (Pat) Example', vehicle: 'Toyota Corolla 2020', service: 'repair', completed_at: '2026-12-22T23:00:00Z',
  lines: [{ source: 'booking', description: 'Repaint the rear bumper\nand blend the edges', amount_cents: 75900 }, { source: 'extra', description: 'Dent under the bumper', amount_cents: 32650 }],
  discount_cents: 2000, total_cents: 106550, gst_cents: 9686, voucher_cents: 10000, card_cents: 96550 };
const invoice = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', number: 1001, kind: 'invoice', issued_at: '2026-12-22T23:05:00Z', journey_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', document };
const plain = { ...invoice, document: { ...document, gst: false, gst_cents: null } };
const { voucher_cents: _voucher, card_cents: _card, ...rest } = document;
const adjustment = { ...invoice, number: 1002, kind: 'adjustment', document: { ...rest, lines: [document.lines[1]], discount_cents: 0, total_cents: 32650, gst_cents: 2968, invoice_number: 1001, invoice_issued_at: invoice.issued_at } };

test('invoices stay off until the name, a valid ABN and the GST answer are all set', () => {
  assert.deepEqual(readInvoiceSettings(settings), { seller: 'Example Pty Ltd', abn: '51 824 753 556', gst: true });
  assert.equal(readInvoiceSettings({ ...settings, SKYCAR_GST_REGISTERED: 'no' }).gst, false);
  for (const change of [{ INVOICES: '' }, { INVOICES: 'true' }, { SKYCAR_GST_REGISTERED: '' }, { SKYCAR_GST_REGISTERED: 'maybe' }, { SKYCAR_LEGAL_NAME: ' ' }, { SKYCAR_ABN: '51824753557' }])
    assert.equal(readInvoiceSettings({ ...settings, ...change }), null, JSON.stringify(change));
});

test('a tax invoice holds everything the ATO asks for', () => {
  const text = JSON.stringify(invoiceView(invoice));
  for (const part of ['Tax invoice', 'Example Pty Ltd', '51 824 753 556', '23 December 2026', 'Trần Đức (Pat) Example', 'Repair: Repaint the rear bumper and blend the edges', 'Extra work: Dent under the bumper', '"quantity":"1"',
    '$759.00', '-$20.00', '$1,065.50', 'GST included in the total', '$96.86', 'Paid with gift voucher', '$100.00', '$965.50']) assert.ok(text.includes(part), part);
});

test('a description that already starts with its label keeps it once', () => {
  const described = (source, description) => invoiceView({ ...plain, document: { ...plain.document, lines: [{ ...document.lines[0], source, description }, document.lines[1]] } }).lines[0].description;
  assert.equal(described('booking', 'Repair: Right rear door.'), 'Repair: Right rear door.');
  assert.equal(described('booking', 'Repair the right rear door.'), 'Repair: Repair the right rear door.');
  assert.equal(described('extra', 'Repair: Right rear door.'), 'Extra work: Repair: Right rear door.');
});

test('without GST registration it never mentions GST or tax', () => {
  for (const row of [plain, { ...adjustment, document: { ...adjustment.document, gst: false, gst_cents: null } }]) {
    assert.doesNotMatch(JSON.stringify(invoiceView(row)), /gst|tax/i);
    assert.doesNotMatch(invoicePdf(row).toString('latin1'), /gst|tax/i);
    assert.doesNotMatch(invoiceFileName(row.kind, false, row.number), /tax/);
  }
});

test('an adjustment note names the invoice it changes', () => {
  const text = JSON.stringify(invoiceView(adjustment));
  for (const part of ['Adjustment note', '1001, issued 23 December 2026', '$326.50', '$29.68', 'refunded']) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /Paid by card|Left to pay/);
});

test('an invoice that does not add up is never printed', () => {
  for (const change of [{ total_cents: 1 }, { gst_cents: null }, { card_cents: 0 }, { abn: '' }, { lines: [] }])
    assert.throws(() => invoiceView({ ...invoice, document: { ...document, ...change } }), /INVALID_INVOICE/, JSON.stringify(change));
});

test('the PDF is well formed, escapes text and runs onto more pages', () => {
  const file = invoicePdf(invoice).toString('latin1');
  assert.ok(file.startsWith('%PDF-1.4') && file.trimEnd().endsWith('%%EOF'));
  assert.ok(file.includes('Tran Duc \\(Pat\\) Example'));
  const xref = Number(/startxref\n(\d+)/.exec(file)[1]);
  assert.ok(file.startsWith('xref', xref));
  [...file.slice(xref).matchAll(/^(\d{10}) 00000 n /gm)].forEach(([, at], index) => assert.ok(file.startsWith(`${index + 1} 0 obj`, Number(at))));
  const lines = Array.from({ length: 20 }, () => ({ source: 'extra', description: `${'x'.repeat(200)} ${'word '.repeat(20)}`, amount_cents: 100 }));
  const long = invoicePdf({ ...invoice, document: { ...document, lines, discount_cents: 0, total_cents: 2000, gst_cents: 182, voucher_cents: 0, card_cents: 2000 } }).toString('latin1');
  assert.ok(Number(/\/Count (\d+)/.exec(long)[1]) > 1);
});

test('the email carries the PDF, and one bad invoice does not stop the next', async () => {
  const calls = [], finished = [];
  const send = createResendSender({ apiKey: 're_test_1234567890', from: 'Skycar <info@skycar.au>', fetchImpl: async (_url, init) => { calls.push(init); return { ok: true, status: 200, json: async () => ({ id: 'm1' }) }; } });
  const summary = await dispatchInvoiceEmails({
    claim: async () => [{ ...invoice, id: 'bad', document: {} }, { ...invoice, email: 'pat@example.com' }],
    finish: async (...args) => { finished.push(args); }, send, baseUrl: 'https://skycar.au',
  });
  assert.deepEqual(summary, { claimed: 2, sent: 1 });
  assert.deepEqual(finished, [['bad', 'failed', 'RENDER_FAILED'], [invoice.id, 'sent', null]]);
  const body = JSON.parse(calls[0].body);
  assert.equal(calls[0].headers['Idempotency-Key'], `skycar-invoice-${invoice.id}`);
  assert.equal(body.subject, 'Your Skycar tax invoice 1001');
  assert.equal(body.attachments[0].filename, 'Skycar-tax-invoice-1001.pdf');
  assert.ok(Buffer.from(body.attachments[0].content, 'base64').toString('latin1').startsWith('%PDF'));
  assert.match(body.text, new RegExp(`https://skycar\\.au/care/journey/${invoice.journey_id}`));
});
