/** A drawn bumper with a made-up plate, so no test or screenshot ever uses a customer's car. */
export async function drawRepair(browser, scratched, covered = false) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await page.setContent(`<body style="margin:0"><svg width="1200" height="900" viewBox="0 0 120 90">
    <defs><linearGradient id="p" x2="0" y2="1"><stop stop-color="#dfe4e8"/><stop offset=".5" stop-color="#a9b2ba"/><stop offset="1" stop-color="#737d86"/></linearGradient>
    <linearGradient id="w" x2="0" y2="1"><stop stop-color="#394149"/><stop offset="1" stop-color="#12161a"/></linearGradient></defs>
    <rect width="120" height="90" fill="#c9ccce"/><rect y="72" width="120" height="18" fill="#85898d"/>
    <path d="M14 36c6-18 14-28 24-29h44c10 1 18 11 24 29z" fill="url(#p)"/><path d="M25 32c5-12 10-19 16-20h38c6 1 11 8 16 20z" fill="url(#w)"/>
    <path d="M6 44c0-6 4-10 10-10h88c6 0 10 4 10 10v26c0 7-4 10-11 10H17c-7 0-11-3-11-10z" fill="url(#p)"/>
    <path d="M9 42h22l-4 10H9zM111 42H89l4 10h18z" fill="#a8252b"/><path d="M8 57h104" stroke="#69727b" stroke-width=".7"/>
    ${covered ? '<rect x="45" y="62" width="30" height="13" fill="#2b2f33"/>' : `<rect x="46" y="63" width="28" height="11" rx="1" fill="#f6f6f2" stroke="#33383d" stroke-width=".6"/><text x="60" y="71" font-family="sans-serif" font-size="7" font-weight="700" text-anchor="middle" fill="#1d3a78">TEST 123</text>`}
    ${scratched ? '<path d="M80 60l22 6M83 64l20 3M86 59l13 9" stroke="#3b4147" stroke-width=".9" stroke-linecap="round"/>' : ''}</svg></body>`);
  const picture = await page.screenshot({ type: 'jpeg', quality: 85 });
  await page.close();
  return picture;
}
