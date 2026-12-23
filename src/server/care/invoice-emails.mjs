// Emails each invoice as a PDF. The database calls and sender are passed in, as in notifications/dispatcher.mjs.
import { invoiceFileName, invoiceTitle } from '../../domain/care/invoice.mjs';
import { emailHtml } from '../notifications/templates.mjs';
import { invoicePdf } from './invoice-pdf.mjs';

export function renderInvoiceEmail(row, baseUrl) {
  const { gst, vehicle } = row.document, title = invoiceTitle(row.kind, gst), refund = row.kind === 'adjustment';
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' && base.hostname !== 'localhost') throw new Error('INVALID_BASE_URL');
  const link = new URL(`/care/journey/${row.journey_id}`, base).toString();
  const heading = `Your ${title.toLowerCase()} from Skycar`;
  const body = [
    refund ? `We’ve refunded work${vehicle ? ` on your ${vehicle}` : ''}. Your ${title.toLowerCase()} is attached.`
      : `The work${vehicle ? ` on your ${vehicle}` : ''} is completed. Your ${title.toLowerCase()} is attached, with nothing left to pay.`,
    'You can also download it any time from your booking.',
  ];
  return {
    subject: `Your Skycar ${title.toLowerCase()} ${row.number}`,
    text: [heading, '', ...body, '', `View your booking: ${link}`, '', '— Skycar car care'].join('\n'),
    html: emailHtml({ heading, body, link, action: 'View your booking' }),
    attachments: [{ filename: invoiceFileName(row.kind, gst, row.number), content: invoicePdf(row).toString('base64') }],
  };
}

/** @param {{ claim: (limit: number) => Promise<any[]>, finish: (id: string, outcome: string, error: string | null) => Promise<void>,
 *   send: (message: any) => Promise<any>, baseUrl: string, limit?: number, log?: (event: string, fields?: Record<string, unknown>) => void }} options */
export async function dispatchInvoiceEmails({ claim, finish, send, baseUrl, limit = 10, log = () => {} }) {
  const summary = { claimed: 0, sent: 0 };
  for (const row of await claim(limit)) {
    summary.claimed++;
    let result = { outcome: 'failed', error: 'RENDER_FAILED' };
    try { result = await send({ to: row.email, ...renderInvoiceEmail(row, baseUrl), idempotencyKey: `skycar-invoice-${row.id}` }); } catch { /* recorded below */ }
    // If this can't be saved, the row is claimed again later and the idempotency key stops a second email.
    try { await finish(row.id, result.outcome, result.error ?? null); } catch { log('invoice_email_finish_failed', { id: row.id }); }
    if (result.outcome === 'sent') summary.sent++; else log('invoice_email_not_sent', { id: row.id, outcome: result.outcome, error: result.error });
  }
  return summary;
}
