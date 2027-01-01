// Draws A4 PDF pages with text, lines and JPEG photos, using the fonts every PDF reader has, so it needs no library.
import { INLINE, MARK_PATH, WORD_PATH } from '../../domain/brand/logo.mjs';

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

export function wrap(text, size, limit) {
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

export const LEFT = 56, RIGHT = 539;
const TOP = 780, BOTTOM = 64;

/** The size of a JPEG in pixels, or null if it can't go in a PDF as it is. */
export function jpegSize(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff; at += 2 + bytes.readUInt16BE(at + 2)) {
    const marker = bytes[at + 1];
    if (marker === 0xda) return null;
    if (![0xc0, 0xc1, 0xc2].includes(marker)) continue;
    const height = bytes.readUInt16BE(at + 5), width = bytes.readUInt16BE(at + 7), colours = bytes[at + 9];
    return width && height && (colours === 1 || colours === 3) ? { width, height, colours } : null;
  }
  return null;
}

/** A document that starts a new page by itself when `down` runs out of room. */
export function createPdf() {
  const pages = [[]], images = [];
  const pdf = {
    y: TOP,
    text(x, value, { size = 10, bold = false, grey = false, right = false } = {}) {
      pages.at(-1).push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${grey ? '0.38' : '0.07'} g ${(right ? x - widthOf(value, size) : x).toFixed(2)} ${pdf.y.toFixed(2)} Td (${literal(value)}) Tj ET`);
    },
    rule() { pages.at(-1).push(`0.8 G 0.7 w ${LEFT} ${pdf.y.toFixed(2)} m ${RIGHT} ${pdf.y.toFixed(2)} l S`); },
    /** Moves down, or to a new page when `needed` more wouldn't fit. */
    down(space, needed = 0) { pdf.y -= space; if (pdf.y - needed < BOTTOM) pdf.newPage(); },
    newPage() { pages.push([]); pdf.y = TOP; },
    /** The logo, the document's name, and the seller. */
    header(title, seller) {
      pages[0].push(logo(LEFT, pdf.y + 18, 150));
      pdf.text(RIGHT, title, { size: 20, right: true });
      pdf.down(34); pdf.text(LEFT, seller.name, { bold: true });
      pdf.down(15); pdf.text(LEFT, `ABN ${seller.abn}`);
      pdf.down(18); pdf.rule();
      pdf.down(6);
    },
    facts(list) {
      for (const [label, value] of list) wrap(value, 10, RIGHT - 210).forEach((part, index) => {
        pdf.down(17); if (!index) pdf.text(LEFT, label, { grey: true }); pdf.text(210, part);
      });
    },
    /** Kept together on one page. */
    totals(list) {
      pdf.down(4, list.length * 20);
      for (const [label, value, main] of list) { pdf.down(20); pdf.text(420, label, { right: true, size: main ? 12 : 10 }); pdf.text(RIGHT, value, { right: true, bold: main, size: main ? 12 : 10 }); }
    },
    /** A JPEG scaled to fit a box whose top left corner is at x and the current height. `size` comes from jpegSize. */
    jpeg(bytes, size, x, width, height) {
      const scale = Math.min(width / size.width, height / size.height), w = size.width * scale, h = size.height * scale;
      images.push({ bytes, ...size });
      pages.at(-1).push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${(pdf.y - h).toFixed(2)} cm /I${images.length} Do Q`);
    },
    finish(title) {
      const firstImage = 6 + pages.length * 2;
      const pictures = images.length ? ` /XObject << ${images.map((_, index) => `/I${index + 1} ${firstImage + index} 0 R`).join(' ')} >>` : '';
      const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
        `<< /Type /Pages /Kids [${pages.map((_, index) => `${6 + index * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
        `<< /Title (${literal(title)}) /Producer (Skycar) >>`];
      pages.forEach((commands, index) => {
        const content = commands.join('\n');
        objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${pictures} >> /Contents ${7 + index * 2} 0 R >>`,
          `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      });
      for (const { bytes, width, height, colours } of images) objects.push(
        `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /${colours === 1 ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n${bytes.toString('latin1')}\nendstream`);
      // Every character is one byte, photos included, so string lengths are byte offsets.
      let file = '%PDF-1.4\n';
      const offsets = objects.map((body, index) => { const at = file.length; file += `${index + 1} 0 obj\n${body}\nendobj\n`; return at; });
      const xref = file.length;
      file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(at => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;
      file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
      return Buffer.from(file, 'latin1');
    },
  };
  return pdf;
}
