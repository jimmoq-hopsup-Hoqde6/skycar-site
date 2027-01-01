// The itemised invoice a customer gives to their insurer, or whoever pays them back (docs/INVOICES.md). It explains an
// invoice that was already issued and never changes what it says.
import { invoiceDate, invoiceTitle, invoiceView } from './invoice.mjs';

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exact = (value, keys) => record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const cents = value => Number.isInteger(value) && value >= 0 && value <= 99_999_999;
const instant = value => value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));
const fail = message => { throw new Error(message); };

export const SPLIT_PARTS = Object.freeze([['labour_cents', 'Labour'], ['paint_cents', 'Paint and materials'], ['parts_cents', 'Parts']]);
export const MAX_SPLIT_ROWS = 30;

/** @typedef {{ source: string, work: string, labour_cents: number, paint_cents: number, parts_cents: number }} SplitItem */
/** @typedef {{ source: string, description: string, technician_price_cents: number | null }} SplitLine */

/** The claim number and number plate as they are saved. Either can be left empty. */
export function readInsurerDetails(value) {
  const clean = (text, pattern) => {
    if (typeof text !== 'string') fail('Unsupported claim details');
    const trimmed = text.trim().replace(/\s+/g, ' ');
    if (trimmed && !pattern.test(trimmed)) fail('Unsupported claim details');
    return trimmed || null;
  };
  if (!record(value)) fail('Unsupported claim details');
  return { claim_number: clean(value.claim_number, /^[a-z0-9][a-z0-9 /._-]{0,39}$/i), registration: clean(value.registration, /^[a-z0-9][a-z0-9 -]{0,15}$/i)?.toUpperCase() ?? null };
}

/** @returns {SplitItem[]} */
export function readPriceSplit(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_SPLIT_ROWS) fail('Unsupported price split');
  return value.map(item => {
    const work = typeof item?.work === 'string' ? item.work.trim().replace(/\s+/g, ' ') : '';
    if (!exact(item, ['source', 'work', ...SPLIT_PARTS.map(([key]) => key)]) || typeof item.source !== 'string' || work.length < 3 || work.length > 200
      || SPLIT_PARTS.some(([key]) => !cents(item[key]))) fail('Unsupported price split');
    return { source: item.source, work, labour_cents: item.labour_cents, paint_cents: item.paint_cents, parts_cents: item.parts_cents };
  });
}

/** What is still missing from each line before the split adds up to the technician's price. Zero is done. */
export const splitLeft = (line, items) => (line.technician_price_cents ?? 0)
  - items.filter(item => item.source === line.source).reduce((sum, item) => sum + item.labour_cents + item.paint_cents + item.parts_cents, 0);

/** Shares an amount by weight, in whole cents that always add up to it. */
export function shareCents(total, weights) {
  const sum = weights.reduce((all, weight) => all + weight, 0);
  if (!sum) fail('Nothing to share by');
  const exactShares = weights.map(weight => total * weight / sum), shares = exactShares.map(Math.floor);
  const order = exactShares.map((share, index) => ({ index, rest: share - shares[index] })).sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (let left = total - shares.reduce((all, share) => all + share, 0), next = 0; left > 0; left--, next++) shares[order[next].index]++;
  return shares;
}

const money = value => new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(value / 100);
const TITLE = 'Itemised repair invoice';
export const insurerFileName = number => `Skycar-itemised-repair-invoice-${number}.pdf`;

/**
 * What the document prints. Prices are the customer's: each line of the invoice is shared out the way the technician split
 * their own price, so they always add up to the invoice. `damage` is what the customer reported.
 * @param {{ invoice: any, claim_number: string | null, registration: string | null, split: SplitItem[] | null, split_at: string | null, split_version: number,
 *   repairer: { name: string, abn: string | null }, damage: string[] }} input
 */
export function insurerInvoiceView({ invoice, claim_number, registration, split, split_at, split_version, repairer, damage }) {
  const original = invoiceView(invoice), { lines, gst } = invoice.document, title = invoiceTitle('invoice', gst);
  const typed = [...(registration ? ['number plate'] : []), ...(claim_number ? ['claim number'] : [])];
  const rows = !split ? original.lines.map(line => ({ work: line.description.replace(/^Repair: Repair: /, 'Repair: '), amounts: [line.amount] })) : lines.flatMap(line => {
    const items = split.filter(item => item.source === line.source);
    const shares = shareCents(line.amount_cents, items.flatMap(item => SPLIT_PARTS.map(([key]) => item[key])));
    return items.map((item, index) => {
      const parts = shares.slice(index * SPLIT_PARTS.length, (index + 1) * SPLIT_PARTS.length);
      return { work: line.source === 'booking' ? item.work : `Extra work: ${item.work}`, amounts: [...parts, parts.reduce((sum, part) => sum + part, 0)].map(value => value ? money(value) : '-') };
    });
  });
  if (split && split.some(item => !lines.some(line => line.source === item.source))) fail('INVALID_INVOICE');
  return {
    title: TITLE,
    seller: original.seller,
    facts: [
      [`Explains ${title.toLowerCase()}`, `${invoice.number}, issued ${invoiceDate(invoice.issued_at)}`],
      ...(claim_number ? [['Claim number', claim_number]] : []),
      ...original.facts.filter(([label]) => ['Customer', 'Car or item'].includes(label)),
      ...(registration ? [['Number plate', registration]] : []),
      ...(damage.length ? [['Damage reported', damage.join(', ')]] : []),
      ...original.facts.filter(([label]) => label === 'Work completed'),
      ['Repaired by', `${repairer.name}${repairer.abn ? `, ABN ${repairer.abn.replace(/^(\d{2})(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4')}` : ''}`],
      ...original.facts.filter(([label]) => label === 'Booking reference'),
    ],
    columns: split ? [...SPLIT_PARTS.map(([, label]) => label), 'Price'] : ['Price'],
    rows,
    totals: original.totals,
    notes: [
      `This explains what ${title.toLowerCase()} ${invoice.number} was for. It isn’t another bill${gst ? ' or another tax invoice' : ''}.`,
      split ? `The technician who did the work split the price on ${invoiceDate(split_at)}${split_version > 1 ? ` (version ${split_version})` : ''}. Each amount includes its share of Skycar’s service fee${gst ? ' and GST' : ''}.`
        : `Prices include labour, materials${gst ? ', GST' : ''} and Skycar’s service fee.`,
      ...(typed.length ? [`The ${typed.join(' and ')} ${typed.length > 1 ? 'were' : 'was'} entered by the customer.`] : []),
    ],
  };
}

/** @typedef {{ number: number, claim_number: string | null, registration: string | null, can_split: boolean, split_asked_at: string | null, split_at: string | null,
 *   technician: string, can_send: boolean, reply_to: string | null, sends: { email: string, status: 'sending' | 'sent' | 'failed', created_at: string }[] }} InsurerInvoice */
const text = value => typeof value === 'string' && value.length > 0;
/** The customer's view, or null when there is nothing to claim with. @returns {InsurerInvoice | null} */
export function readInsurerInvoice(value) {
  if (value === null) return null;
  if (!record(value) || !Number.isInteger(value.number) || !(value.claim_number === null || text(value.claim_number)) || !(value.registration === null || text(value.registration))
    || typeof value.can_split !== 'boolean' || !instant(value.split_asked_at) || !instant(value.split_at) || !text(value.technician) || typeof value.can_send !== 'boolean'
    || !(value.reply_to === null || text(value.reply_to)) || !Array.isArray(value.sends)
    || value.sends.some(send => !record(send) || !text(send.email) || !['sending', 'sent', 'failed'].includes(send.status) || !text(send.created_at) || !instant(send.created_at))) fail('Unsupported itemised invoice');
  return /** @type {InsurerInvoice} */ (value);
}

/** @typedef {{ lines: SplitLine[], split: SplitItem[] | null, split_at: string | null, suggestions: string[] }} SplitRequest */
/** The technician's view, or null when the customer hasn't asked. @returns {SplitRequest | null} */
export function readSplitRequest(value) {
  if (value === null) return null;
  if (!record(value) || !Array.isArray(value.lines) || !value.lines.length || value.lines.some(line => !record(line) || !text(line.source) || !text(line.description) || !Number.isInteger(line.technician_price_cents))
    || !instant(value.split_at) || !Array.isArray(value.suggestions) || value.suggestions.some(item => !text(item))) fail('Unsupported price split');
  return { lines: value.lines, split: value.split === null ? null : readPriceSplit(value.split), split_at: value.split_at, suggestions: value.suggestions };
}
