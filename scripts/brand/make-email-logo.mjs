// Draws the logo picture used in emails (public/images/brand/skycar-email.png) from the same outlines as the app.
// Run: PLAYWRIGHT_MODULE=<path to playwright/index.mjs> node scripts/brand/make-email-logo.mjs
import { INLINE, MARK_PATH, WORD_PATH } from '../../src/domain/brand/logo.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 154, height: 22 }, deviceScaleFactor: 3 });
await page.setContent(`<body style="margin:0;background:#0b0c0e"><svg width="154" height="22" viewBox="0 0 ${INLINE.width} ${INLINE.height}">
<linearGradient id="s" gradientUnits="userSpaceOnUse" x1="0" y1="1" x2="0" y2="17"><stop offset=".25" stop-color="#fff"/><stop offset="1" stop-color="#9aa2aa"/></linearGradient>
<g fill="url(#s)"><path transform="translate(0 ${INLINE.markY}) scale(${INLINE.markScale})" d="${MARK_PATH}"/><path transform="translate(${INLINE.wordX} ${INLINE.wordY})" d="${WORD_PATH}"/></g></svg>`);
await page.screenshot({ path: new URL('../../public/images/brand/skycar-email.png', import.meta.url).pathname });
await browser.close();
