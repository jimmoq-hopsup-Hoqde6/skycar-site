// The itemised invoice for an insurer as an A4 PDF, with the before and after photos on the pages behind it.
import { insurerInvoiceView } from '../../domain/care/insurer-invoice.mjs';
import { createPdf, jpegSize, LEFT, RIGHT, wrap } from './pdf.mjs';

// Right edges of the amount columns, last one at the margin.
const COLUMNS = { 1: [RIGHT], 4: [325, 410, 470, RIGHT] };
const GAP = 14, PHOTO_WIDTH = (RIGHT - LEFT - GAP) / 2, PHOTO_HEIGHT = 190;

/** @param {any} input see insurerInvoiceView @param {{ title: string, photos: Buffer[] }[]} groups */
export function insurerInvoicePdf(input, groups) {
  const view = insurerInvoiceView(input), pdf = createPdf(), columns = COLUMNS[view.columns.length], workWidth = view.columns.length === 1 ? 380 : 195;
  pdf.header(view.title, view.seller);
  pdf.facts(view.facts);
  pdf.down(36, 40); pdf.text(LEFT, 'Work', { grey: true, size: 9 });
  view.columns.forEach((label, index) => pdf.text(columns[index], label, { grey: true, size: 9, right: true }));
  pdf.down(9); pdf.rule();
  for (const row of view.rows) {
    wrap(row.work, 10, workWidth).forEach((part, index) => {
      pdf.down(index ? 14 : 19); pdf.text(LEFT, part);
      if (!index) row.amounts.forEach((amount, column) => pdf.text(columns[column], amount, { right: true }));
    });
    pdf.down(10); pdf.rule();
  }
  pdf.totals(view.totals);
  pdf.down(16);
  for (const note of view.notes) wrap(note, 9, RIGHT - LEFT).forEach((part, index) => { pdf.down(index ? 12 : 16); pdf.text(LEFT, part, { size: 9, grey: true }); });

  const shown = groups.map(({ title, photos }) => ({ title, photos: photos.map(bytes => ({ bytes, size: jpegSize(bytes) })).filter(photo => photo.size) })).filter(group => group.photos.length);
  if (shown.length) pdf.newPage();
  for (const { title, photos } of shown) {
    pdf.down(4, PHOTO_HEIGHT + 24); pdf.text(LEFT, title, { size: 14 }); pdf.down(14);
    for (let index = 0; index < photos.length; index += 2) {
      if (index) pdf.down(0, PHOTO_HEIGHT);
      photos.slice(index, index + 2).forEach(({ bytes, size }, column) => pdf.jpeg(bytes, size, LEFT + column * (PHOTO_WIDTH + GAP), PHOTO_WIDTH, PHOTO_HEIGHT));
      pdf.down(PHOTO_HEIGHT + GAP);
    }
    pdf.down(18);
  }
  return pdf.finish(`${view.title} ${input.invoice.number}`);
}
