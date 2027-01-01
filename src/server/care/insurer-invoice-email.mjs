// The email that carries an itemised invoice to an insurer, or whoever pays the customer back. The wording is fixed, so a
// customer can't use it to send a message of their own.
import { invoiceFileName, invoiceTitle } from '../../domain/care/invoice.mjs';
import { insurerFileName } from '../../domain/care/insurer-invoice.mjs';
import { emailHtml } from '../notifications/templates.mjs';
import { invoicePdf } from './invoice-pdf.mjs';
import { insurerInvoicePdf } from './insurer-invoice-pdf.mjs';

export function renderInsurerEmail({ input, groups, replyTo, baseUrl }) {
  const { invoice, claim_number } = input, { gst, buyer, vehicle, total_cents } = invoice.document;
  const title = invoiceTitle('invoice', gst).toLowerCase(), customer = buyer ?? 'a Skycar customer';
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' && base.hostname !== 'localhost') throw new Error('INVALID_BASE_URL');
  const total = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(total_cents / 100);
  const photos = groups.some(group => group.photos.length);
  const heading = `Repair invoice${vehicle ? ` for a ${vehicle}` : ''}`;
  const body = [
    `${buyer ?? 'A Skycar customer'} asked us to send you this invoice for a finished repair${vehicle ? ` to their ${vehicle}` : ''}. They have paid Skycar ${total} in full.`,
    ...(claim_number ? [`Claim number: ${claim_number}`] : []),
    `Attached: the itemised invoice${photos ? ' with before and after photos' : ''}, and ${title} ${invoice.number}.`,
    `Please reply to ${customer} directly at ${replyTo}. Any payment is between you and them, so please don’t pay Skycar.`,
  ];
  return {
    subject: `${claim_number ? `Claim ${claim_number}: ` : ''}Skycar repair invoice ${invoice.number}`,
    text: [heading, '', ...body, '', '— Skycar car care'].join('\n'),
    html: emailHtml({ heading, body, link: base.toString(), footer: 'You’re receiving this because a customer asked us to send it to you.' }),
    attachments: [
      { filename: insurerFileName(invoice.number), content: insurerInvoicePdf(input, groups).toString('base64') },
      { filename: invoiceFileName('invoice', gst, invoice.number), content: invoicePdf(invoice).toString('base64') },
    ],
    replyToCustomer: replyTo,
  };
}
