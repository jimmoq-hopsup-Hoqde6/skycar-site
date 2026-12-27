// Draws an invoice as an A4 PDF using the fonts every PDF reader has, so it needs no library.
import { INLINE, MARK_PATH, WORD_PATH } from '../../domain/brand/logo.mjs';
import { invoiceView } from '../../domain/care/invoice.mjs';

// Helvetica letter widths for characters 32 to 126, in thousandths of the font size (Adobe's published metrics).
const WIDTHS = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const CP1252 = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, 'Š': 0x8a, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99, 'š': 0x9a, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f };
const PLAIN = { 'đ': 'd', 'Đ': 'D', 'ł': 'l', 'Ł': 'L', 'ı': 'i' };

// These fonts cover Western European letters. Others lose their accents (Nguyễn prints as Nguyen); anything else prints as "?".
function encode(text) {
  const bytes = [];
  for (const char of String(text).normalize('NFC')) {
    const code = char.codePointAt(0);
    if ((code >= 32 && code < 127) || (code >= 160 && code < 256)) bytes.push(code);
    else if (CP1252[char]) bytes.push(CP1252[char]);
    else {
      const plain = PLAIN[char] ?? char.normalize('NFD').replace(/\p{M}/gu, '');
      bytes.push(/^[\x20-\x7e]$/.test(plain) ? plain.charCodeAt(0) : 63);
    }
  }
  return bytes;
}
// Bold digits are as wide as regular ones, so amounts can be bold and still line up. Bold words can't be right-aligned.
const widthOf = (text, size) => encode(text).reduce((sum, code) => sum + (WIDTHS[code - 32] ?? 600), 0) * size / 1000;
const literal = text => encode(text).map(code => code === 40 || code === 41 || code === 92 ? `\\${String.fromCharCode(code)}`
  : code > 126 ? `\\${code.toString(8)}` : String.fromCharCode(code)).join('');

function wrap(text, size, limit) {
  const lines = [''];
  for (let word of text.split(' ')) {
    const joined = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (widthOf(joined, size) <= limit) { lines[lines.length - 1] = joined; continue; }
    if (lines.at(-1)) lines.push('');
    while (widthOf(word, size) > limit) {
      let cut = word.length - 1;
      while (widthOf(word.slice(0, cut), size) > limit) cut--;
      lines[lines.length - 1] = word.slice(0, cut); lines.push(''); word = word.slice(cut);
    }
    lines[lines.length - 1] = word;
  }
  return lines;
}

// Turns one logo outline into PDF drawing commands. The logo only uses straight lines and simple (quadratic) curves.
function outline(path) {
  let x = 0, y = 0, startX = 0, startY = 0;
  const out = [], n = value => value.toFixed(3);
  for (const [, letter, rest] of path.matchAll(/([MLHVQZ])([^MLHVQZ]*)/g)) {
    const v = (rest.match(/-?\d*\.?\d+/g) ?? []).map(Number), step = { M: 2, L: 2, H: 1, V: 1, Q: 4, Z: 0 }[letter];
    if (letter === 'Z') { out.push('h'); x = startX; y = startY; continue; }
    for (let i = 0; i < v.length; i += step) {
      if (letter === 'Q') {
        const [cx, cy, ex, ey] = v.slice(i, i + 4);
        out.push(`${[x + 2 * (cx - x) / 3, y + 2 * (cy - y) / 3, ex + 2 * (cx - ex) / 3, ey + 2 * (cy - ey) / 3, ex, ey].map(n).join(' ')} c`);
        x = ex; y = ey; continue;
      }
      if (letter === 'H') x = v[i]; else if (letter === 'V') y = v[i]; else { x = v[i]; y = v[i + 1]; }
      const move = letter === 'M' && i === 0;
      if (move) { startX = x; startY = y; }
      out.push(`${n(x)} ${n(y)} ${move ? 'm' : 'l'}`);
    }
  }
  return out.join('\n');
}
/** The logo in black with its top left corner at x, y. PDF pages count upwards, so the outlines are flipped. */
const logo = (x, y, width) => {
  const scale = width / INLINE.width;
  return `q 0.04 g ${scale.toFixed(4)} 0 0 ${(-scale).toFixed(4)} ${x} ${y.toFixed(2)} cm\nq ${INLINE.markScale} 0 0 ${INLINE.markScale} 0 ${INLINE.markY} cm\n${outline(MARK_PATH)}\nf Q\nq 1 0 0 1 ${INLINE.wordX} ${INLINE.wordY} cm\n${outline(WORD_PATH)}\nf Q Q`;
};

const LEFT = 56, RIGHT = 539, TOP = 780, BOTTOM = 64;

export function invoicePdf(invoice) {
  const view = invoiceView(invoice), pages = [[]];
  let y = TOP;
  const text = (x, value, { size = 10, bold = false, grey = false, right = false } = {}) => pages.at(-1).push(
    `BT /${bold ? 'F2' : 'F1'} ${size} Tf ${grey ? '0.38' : '0.07'} g ${(right ? x - widthOf(value, size) : x).toFixed(2)} ${y.toFixed(2)} Td (${literal(value)}) Tj ET`);
  const rule = () => pages.at(-1).push(`0.8 G 0.7 w ${LEFT} ${y.toFixed(2)} m ${RIGHT} ${y.toFixed(2)} l S`);
  const down = (space, needed = 0) => { y -= space; if (y - needed < BOTTOM) { pages.push([]); y = TOP; } };

  pages[0].push(logo(LEFT, y + 18, 150));
  text(RIGHT, view.title, { size: 20, right: true });
  down(34); text(LEFT, view.seller.name, { bold: true });
  down(15); text(LEFT, `ABN ${view.seller.abn}`);
  down(18); rule();
  down(6);
  for (const [label, value] of view.facts) wrap(value, 10, RIGHT - 210).forEach((part, index) => {
    down(17); if (!index) text(LEFT, label, { grey: true }); text(210, part);
  });
  if (view.reason) { down(26); text(LEFT, view.reason); }
  down(36); text(LEFT, 'Description', { grey: true, size: 9 }); text(410, 'Quantity', { grey: true, size: 9, right: true }); text(RIGHT, view.amountHeading, { grey: true, size: 9, right: true });
  down(9); rule();
  for (const line of view.lines) {
    wrap(line.description, 10, 290).forEach((part, index) => {
      down(index ? 14 : 19); text(LEFT, part);
      if (!index) { text(410, line.quantity, { right: true }); text(RIGHT, line.amount, { right: true }); }
    });
    down(10); rule();
  }
  // Keep the totals together on one page.
  down(4, view.totals.length * 20);
  for (const [label, value, main] of view.totals) { down(20); text(420, label, { right: true, size: main ? 12 : 10 }); text(RIGHT, value, { right: true, bold: main, size: main ? 12 : 10 }); }

  const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${6 + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Title (${literal(`${view.title} ${invoice.number}`)}) /Producer (Skycar) >>`];
  pages.forEach((commands, index) => {
    const content = commands.join('\n');
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + index * 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  // Everything written is plain ASCII, so string lengths are byte offsets.
  let file = '%PDF-1.4\n';
  const offsets = objects.map((body, index) => { const at = file.length; file += `${index + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(at => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(file, 'latin1');
}
