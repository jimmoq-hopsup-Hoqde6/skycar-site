// Draws an invoice as an A4 PDF.
import { invoiceView } from '../../domain/care/invoice.mjs';
import { createPdf, LEFT, RIGHT, wrap } from './pdf.mjs';

export function invoicePdf(invoice) {
  const view = invoiceView(invoice), pdf = createPdf();
  pdf.header(view.title, view.seller);
  pdf.facts(view.facts);
  if (view.reason) { pdf.down(26); pdf.text(LEFT, view.reason); }
  pdf.down(36); pdf.text(LEFT, 'Description', { grey: true, size: 9 }); pdf.text(410, 'Quantity', { grey: true, size: 9, right: true }); pdf.text(RIGHT, view.amountHeading, { grey: true, size: 9, right: true });
  pdf.down(9); pdf.rule();
  for (const line of view.lines) {
    wrap(line.description, 10, 290).forEach((part, index) => {
      pdf.down(index ? 14 : 19); pdf.text(LEFT, part);
      if (!index) { pdf.text(410, line.quantity, { right: true }); pdf.text(RIGHT, line.amount, { right: true }); }
    });
    pdf.down(10); pdf.rule();
  }
  pdf.totals(view.totals);
  return pdf.finish(`${view.title} ${invoice.number}`);
}
