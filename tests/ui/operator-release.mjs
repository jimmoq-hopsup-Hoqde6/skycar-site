import assert from 'node:assert/strict';
export async function verifyOperatorRelease(page, origin) {
  const id = '11111111-1111-4111-8111-111111111111',
    operator = 'qa-operator',
    now = new Date().toISOString();
  const expert = {
    id: 'tech',
    business_name: 'Mazda QA technician',
    description: 'QA',
    services: ['repair'],
    postcodes: ['5000'],
    insurance_valid_until: '2030-12-31',
    active: true,
  };
  const booking = {
    id,
    kind: 'guest',
    state: 'completed',
    revision: 4,
    request: { vehicle: '2019 Mazda CX-5', service: 'repair', description: 'QA repair', created_at: now },
    details: { suburb: 'Adelaide' },
    quotes: [
      {
        id: 'quote',
        expert_name: expert.business_name,
        scope_summary: 'QA repair',
        total_price_cents: 25300,
        currency: 'AUD',
        status: 'selected',
        expires_at: now,
        starts_at: now,
        ends_at: now,
      },
    ],
    selected_quote_id: 'quote',
    appointment: null,
    photos: [],
    completion_photos: [],
    completion_review: { state: 'confirmed' },
    events: [],
    payment: { status: 'held', amount_cents: 25300, held_at: now },
  };
  let blocked = 'open_issue',
    transfer = null,
    writes = 0;
  const summary = () => ({
    payment_id: 'payment',
    expert_id: expert.id,
    expert_name: expert.business_name,
    destination: 'acct_QA',
    amount: 22000,
    blocked,
    transfer,
    pending: false,
    test_mode: true,
    issues: [],
  });
  const respond = (route, data) =>
    route.fulfill({ json: { data }, headers: { 'X-Skycar-Account': operator } });
  await page.route(
    (url) =>
      url.pathname === '/api/v1/operations/care' || url.pathname.startsWith('/api/v1/operations/care/'),
    (route) => {
      const req = route.request(),
        url = new URL(req.url());
      if (url.pathname.endsWith('/release')) {
        if (req.method() === 'POST') {
          assert.deepEqual(req.postDataJSON(), {
            action: 'release',
            confirmed: true,
            amount: 22000,
            destination: 'acct_QA',
            payment_id: 'payment',
            operator,
          });
          transfer = 'tr_QA';
          writes++;
        }
        return respond(route, summary());
      }
      return respond(
        route,
        url.searchParams.has('id')
          ? booking
          : {
              queue: [{ ...booking, description: 'Mazda QA job', service: 'repair', created_at: now }],
              experts: [expert],
              integrations: {},
            },
      );
    },
  );
  async function open() {
    await page.goto(origin + '/operations/care');
    await page.locator('.operations-queue button').first().click();
  }
  await open();
  await page.getByText('An issue is open.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Release technician payment' }).count(), 0);
  blocked = null;
  await open();
  const send = page.getByRole('button', { name: 'Release technician payment' });
  await send.click();
  assert.equal(writes, 0);
  await page.getByLabel(/I authorise the/).check();
  await send.click();
  await page.getByText('Stripe transfer tr_QA').waitFor();
  assert.equal(writes, 1);
  assert.equal(await send.count(), 0);
  console.log(
    'PASS: operator checks the technician amount, resolves blockers and explicitly confirms the test transfer',
  );
}
