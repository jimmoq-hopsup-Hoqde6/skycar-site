// Invoices (docs/INVOICES.md): when they are on, what they are called and what each one says.
import { readAbn } from '../legal/business.mjs';

/**
 * Null keeps invoices off. The words "tax invoice" and any GST amount depend on SKYCAR_GST_REGISTERED, so there is no default.
 * @param {Record<string, string | undefined>} env
 */
export function readInvoiceSettings(env) {
  const seller = env.SKYCAR_LEGAL_NAME?.trim() ?? '', abn = readAbn(env.SKYCAR_ABN);
  const gst = { yes: true, no: false }[env.SKYCAR_GST_REGISTERED?.trim().toLowerCase() ?? ''];
  if (env.INVOICES !== 'on' || seller.length < 2 || seller.length > 120 || !abn || gst === undefined) return null;
  return { seller, abn, gst };
}

export const invoiceTitle = (kind, gst) => kind === 'invoice' ? (gst ? 'Tax invoice' : 'Invoice') : (gst ? 'Adjustment note' : 'Credit note');
export const invoiceFileName = (kind, gst, number) => `Skycar-${invoiceTitle(kind, gst).toLowerCase().replaceAll(' ', '-')}-${number}.pdf`;

const money = cents => new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(cents / 100);
export const invoiceDate = value => new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Adelaide' }).format(new Date(value));

const wholeCents = value => Number.isSafeInteger(value) && value >= 0;
const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

// Quotes built from the estimate already start with "Repair: ", so the label isn't added twice.
const lineText = (label, description) => {
  const text = description.replace(/\s+/g, ' ').trim();
  return text.startsWith(`${label}: `) ? text : `${label}: ${text}`;
};

/** The parts of a saved invoice that get printed. Throws rather than print a wrong or incomplete document. */
export function invoiceView({ number, kind, issued_at, journey_id, document: d }) {
  const lines = d?.lines, adjustment = kind === 'adjustment';
  if (!['invoice', 'adjustment'].includes(kind) || !Number.isSafeInteger(number) || !validDate(issued_at) || !d.seller || !d.abn || typeof d.gst !== 'boolean'
    || !Array.isArray(lines) || !lines.length || lines.some(line => !line.description || !wholeCents(line.amount_cents))
    || !wholeCents(d.total_cents) || !wholeCents(d.discount_cents) || d.gst !== wholeCents(d.gst_cents)
    || lines.reduce((sum, line) => sum + line.amount_cents, 0) - d.discount_cents !== d.total_cents
    || (adjustment ? !Number.isSafeInteger(d.invoice_number) || !validDate(d.invoice_issued_at) : d.voucher_cents + d.card_cents !== d.total_cents)) throw new Error('INVALID_INVOICE');
  const title = invoiceTitle(kind, d.gst);
  const work = d.service === 'cleaning' ? 'Car care' : 'Repair';
  return {
    title,
    seller: { name: d.seller, abn: d.abn },
    facts: [
      [`${title} number`, String(number)],
      ['Date issued', invoiceDate(issued_at)],
      ...(adjustment ? [[`For ${invoiceTitle('invoice', d.gst).toLowerCase()}`, `${d.invoice_number}, issued ${invoiceDate(d.invoice_issued_at)}`]] : []),
      ...(d.buyer ? [['Customer', d.buyer]] : []),
      ...(d.vehicle ? [[d.service === 'cleaning' ? 'Car' : 'Car or item', d.vehicle]] : []),
      ...(validDate(d.completed_at) ? [['Work completed', invoiceDate(d.completed_at)]] : []),
      ['Booking reference', journey_id],
    ],
    reason: adjustment ? 'This work was refunded, so its price on the original invoice is reduced to zero.' : null,
    amountHeading: `${adjustment ? 'Refunded' : 'Price'}${d.gst ? ' (including GST)' : ''}`,
    lines: lines.map(line => ({ description: lineText(line.source === 'booking' ? work : 'Extra work', line.description), quantity: '1', amount: money(line.amount_cents) })),
    totals: [
      ...(d.discount_cents ? [['Referral discount', `-${money(d.discount_cents)}`]] : []),
      [adjustment ? 'Total reduction' : 'Total', money(d.total_cents), true],
      ...(d.gst ? [[adjustment ? 'GST included in this reduction' : 'GST included in the total', money(d.gst_cents)]] : []),
      ...(adjustment ? [] : [
        ...(d.voucher_cents ? [['Paid with gift voucher', money(d.voucher_cents)]] : []),
        ...(d.card_cents ? [['Paid by card', money(d.card_cents)]] : []),
        ['Left to pay', money(0)],
      ]),
    ],
  };
}

/** @typedef {{ id: string, number: number, kind: 'invoice' | 'adjustment', gst: boolean, issued_at: string, total_cents: number, vehicle: string | null, vehicle_id: string | null, saved: boolean }} InvoiceSummary */

/** What a list shows for one saved invoice. @returns {InvoiceSummary} */
export function invoiceSummary(row) {
  return { id: row.id, number: row.number, kind: row.kind, gst: row.document.gst === true, issued_at: row.issued_at, total_cents: row.document.total_cents,
    vehicle: row.document.vehicle ?? null, vehicle_id: row.vehicle_id ?? null, saved: row.owner_user_id !== null };
}
