// The Skycar logo at the top of every email. Email apps can't draw our outlines, so this is a picture on its own black band:
// it looks the same in light and dark mode. The styled words show when pictures are blocked.
/** @param {string | URL} baseUrl any address on the Skycar site */
export function emailBrand(baseUrl) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px"><tr><td bgcolor="#0b0c0e" style="background:#0b0c0e;border-radius:12px 12px 0 0;padding:22px 28px">
<img src="${new URL('/images/brand/skycar-email.png', baseUrl).href}" width="154" height="22" alt="SKYCAR" style="display:block;border:0;color:#ffffff;font-size:18px;font-weight:700;font-style:italic;letter-spacing:.14em"></td></tr></table>`;
}
