// Technician news: the page opens on the technician's own trade, the job inbox points to it, and staff publish from a phone (mock API).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { mockSettings } from './technician-settings-mock.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const PORT = 3283, origin = `http://127.0.0.1:${PORT}`, shots = '.garage-qa';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', String(PORT)], { stdio: 'ignore' });
let browser;
try {
  let ready = false;
  for (let i = 0; i < 150 && !ready; i++) { try { ready = (await fetch(origin)).ok; } catch { /* starting */ } if (!ready) await new Promise(done => setTimeout(done, 100)); }
  assert.ok(ready);
  await mkdir(shots, { recursive: true });
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const errors = [];
  const open = async () => { const page = await context.newPage(); page.setDefaultTimeout(20000); page.on('pageerror', error => errors.push(error.message)); return page; };
  const fits = async page => { for (const width of [320, 1280, 390]) { await page.setViewportSize({ width, height: 844 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `width ${width}`); } };
  const ago = hours => new Date(Date.now() - hours * 3600000).toISOString();
  const post = (n, item) => ({ id: `${n}1111111-1111-4111-8111-111111111111`, areas: [], link: null, ends_on: null, ...item });
  const posts = [
    post(1, { kind: 'discount', audience: 'repair', areas: ['SA', 'VIC'], title: 'Example: 15% off paint supplies', body: 'Example Paint Supplies gives every Skycar technician 15% off.\nShow your Skycar ID card in the shop.', link: 'https://www.supplier.example/', ends_on: '2027-03-31', published_at: ago(2) }),
    post(2, { kind: 'product', audience: 'cleaning', title: 'Example: a gentler wheel cleaner', body: 'Safe on painted and polished wheels.', published_at: ago(20) }),
    post(3, { kind: 'spotlight', audience: 'all', title: 'Example: well done, Sam', body: 'Five jobs this week, and every customer gave five stars.', published_at: ago(30) }),
  ];

  // ---- Technician ----
  const account = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', headers = { 'X-Skycar-Account': account };
  const tech = await open();
  let services = ['repair'], down = false, shown = posts;
  await tech.route('**/api/v1/technician/**', route => route.fulfill({ status: 503, json: { error: { message: 'Not in this test.' } } }));
  await tech.route('**/api/v1/technician/news', route => down ? route.fulfill({ status: 503, json: { error: { message: 'The news could not be loaded or saved. Please try again.' } } }) : route.fulfill({ headers, json: { data: { services, posts: shown } } }));
  await mockSettings(tech, account);
  await tech.route('**/api/v1/technician/jobs', route => route.fulfill({ headers, json: { data: { jobs: [], has_more: false,
    profile: { expert_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', business_name: 'Synthetic Panel Care', description: 'Repairs', services: ['repair'], postcodes: ['5000'], insurance_valid_until: '2030-12-31' } } } }));
  await tech.goto(`${origin}/technician/profile`);
  const notice = tech.getByRole('region', { name: 'Example: 15% off paint supplies' });
  await notice.getByRole('link', { name: 'Read this and 1 more' }).click();
  await tech.getByRole('heading', { name: 'Example: well done, Sam' }).waitFor();
  const headings = () => tech.locator('.news-post h2').allTextContents();
  const button = name => tech.getByRole('button', { name, exact: true });
  assert.equal(await button('Scratch and dent repair').getAttribute('aria-pressed'), 'true', 'opens on their own trade');
  assert.deepEqual(await headings(), [posts[0].title, posts[2].title]);
  assert.equal(await tech.getByText('New', { exact: true }).count(), 2);
  assert.equal(await tech.getByRole('link', { name: 'Open supplier.example' }).getAttribute('rel'), 'noopener noreferrer');
  await tech.getByText(/For scratch and dent repair in Adelaide and SA, Melbourne and VIC · Until 31 March 2027/).waitFor();
  await fits(tech);
  await tech.screenshot({ path: `${shots}/news-technician.png`, fullPage: true });
  await button('Cleaning and detailing').click(); assert.deepEqual(await headings(), [posts[1].title, posts[2].title]);
  await button('All').click(); assert.equal((await headings()).length, 3);

  await tech.goto(`${origin}/technician/profile`);
  await tech.getByRole('heading', { name: 'Synthetic Panel Care' }).waitFor(); await tech.waitForLoadState('networkidle');
  assert.equal(await notice.count(), 0, 'read news isn’t announced again');
  services = ['repair', 'cleaning'];
  await tech.goto(`${origin}/technician/news`); await tech.getByRole('heading', { name: posts[1].title }).waitFor();
  assert.equal(await button('All').getAttribute('aria-pressed'), 'true', 'someone who does both starts with everything');
  shown = []; await tech.reload(); await tech.getByRole('heading', { name: 'No news yet' }).waitFor();
  down = true; await tech.reload(); await tech.getByRole('alert').getByText('The news could not be loaded').waitFor();
  down = false; shown = posts; await button('Try again').click(); await tech.getByRole('heading', { name: posts[0].title }).waitFor();

  // ---- Staff ----
  const staff = await open();
  let list = [], fail = true;
  const sent = [];
  await staff.route('**/api/v1/operations/technician-news', route => {
    if (route.request().method() === 'POST') {
      const { action, id, ...input } = route.request().postDataJSON(); sent.push({ action, id, ...input });
      if (fail) { fail = false; return route.abort(); }
      if (action === 'remove') list = list.filter(item => item.id !== id);
      else list = [{ published_at: ago(0), ...list.find(item => item.id === id), id, ...input, link: input.link && 'https://supplier.example/' }, ...list.filter(item => item.id !== id)];
      return route.fulfill({ json: { data: { saved: true } } });
    }
    return route.fulfill({ json: { data: { posts: list } } });
  });
  await staff.goto(`${origin}/operations/news`);
  await staff.getByText('Nothing yet. Your first news will show here.').waitFor();
  await staff.getByRole('button', { name: 'Publish' }).click();
  await staff.getByText('Choose who it is for.').waitFor(); assert.equal(sent.length, 0);
  await staff.getByRole('radio', { name: 'Scratch and dent repair', exact: true }).check();
  assert.equal(await staff.getByRole('checkbox', { name: 'Everywhere' }).isChecked(), true);
  await staff.getByRole('checkbox', { name: 'Adelaide and SA' }).check(); await staff.getByRole('checkbox', { name: 'Melbourne and VIC' }).check();
  assert.equal(await staff.getByRole('checkbox', { name: 'Everywhere' }).isChecked(), false);
  await staff.getByRole('radio', { name: 'Discount', exact: true }).check();
  await staff.getByText('Pass on the whole discount.').waitFor();
  await staff.getByLabel('Heading').fill('Example: 15% off paint supplies');
  await staff.getByLabel('Your news').fill('Show your Skycar ID card in the shop.');
  await staff.getByLabel('Web address').fill('supplier.example');
  const preview = staff.getByRole('region', { name: 'Preview' });
  await preview.getByRole('link', { name: 'Open supplier.example' }).waitFor();
  await fits(staff);
  await staff.screenshot({ path: `${shots}/news-staff.png`, fullPage: true });
  await staff.getByRole('button', { name: 'Publish' }).click();
  await staff.getByRole('alert').getByText('Check your connection').waitFor();
  assert.equal(await staff.getByLabel('Heading').inputValue(), 'Example: 15% off paint supplies', 'a failed try keeps the words');
  await staff.getByRole('button', { name: 'Publish' }).click();
  await staff.getByText('Published. Technicians can read it now.').waitFor();
  assert.equal(sent[0].id, sent[1].id, 'trying again never publishes twice');
  assert.deepEqual(sent[1].areas, ['SA', 'VIC']);
  assert.equal(await staff.getByLabel('Heading').inputValue(), '');
  await staff.getByRole('button', { name: 'Change: Example: 15% off paint supplies' }).click();
  await staff.getByLabel('Heading').fill('Example: 20% off paint supplies');
  await staff.getByRole('button', { name: 'Save changes' }).click();
  await staff.getByText('Your changes are saved.').waitFor(); assert.equal(sent[2].id, sent[0].id);
  await staff.getByRole('button', { name: 'Take down: Example: 20% off paint supplies' }).click();
  await staff.getByRole('button', { name: 'Yes, take it down' }).click();
  await staff.getByText('Nothing yet. Your first news will show here.').waitFor();
  assert.deepEqual(sent[3], { action: 'remove', id: sent[0].id });

  assert.deepEqual(errors, []);
  console.log('PASS: technicians read the news for their trade; staff publish, change and take down.');
} finally { await browser?.close(); server.kill('SIGTERM'); }
