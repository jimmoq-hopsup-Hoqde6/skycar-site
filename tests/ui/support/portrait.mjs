/** A drawn person, so no test or screenshot ever uses a real face. */
export async function drawPortrait(browser) {
  const page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  await page.setContent(`<body style="margin:0"><svg width="900" height="1200" viewBox="0 0 90 120">
    <defs><linearGradient id="b" x2="0" y2="1"><stop stop-color="#aab4bd"/><stop offset="1" stop-color="#59626b"/></linearGradient></defs>
    <rect width="90" height="120" fill="url(#b)"/><path d="M8 120c0-26 14-36 37-36s37 10 37 36" fill="#1b1f24"/><path d="M36 82l9 12 9-12v-12H36z" fill="#c98f6c"/>
    <path d="M30 84l15 14 15-14 5 4-12 18-8-8-8 8-12-18z" fill="#30363d"/><ellipse cx="45" cy="52" rx="17" ry="22" fill="#dba481"/>
    <path d="M27 50c-2-20 8-27 19-27s20 8 17 27c-2-9-5-13-8-15-7 3-17 3-22 0-3 3-5 7-6 15z" fill="#3a2a20"/>
    <circle cx="38" cy="52" r="1.7" fill="#22262a"/><circle cx="52" cy="52" r="1.7" fill="#22262a"/><path d="M34.5 47.500q3.5-2 6.5 0M49 47.500q3.5-2 6.5 0" stroke="#3a2a20" stroke-width="1.3" fill="none"/>
    <path d="M45 53v6l-2 1" stroke="#b97f5f" fill="none"/><path d="M39 65q6 5 12 0" stroke="#8f4f3d" stroke-width="1.4" fill="none" stroke-linecap="round"/></svg></body>`);
  const picture = await page.screenshot({ type: 'jpeg', quality: 85 });
  await page.close();
  return picture;
}
