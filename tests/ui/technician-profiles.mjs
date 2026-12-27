// Quote cards with technician facts (#202), against synthetic quotes.
import assert from 'node:assert/strict';

export async function verifyTechnicianProfiles(page, origin, screenshots) {
  const id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', account = 'guest:' + id;
  const later = hours => new Date(Date.now() + hours * 3600000).toISOString();
  const quote = (n, expert_name, total_price_cents, technician, price_reason, far_above_estimate) => ({
    id: `${n}0000000-0000-4000-8000-000000000000`, expert_id: `${n}1111111-1111-4111-8111-111111111111`,
    expert_name, expert_description: 'Synthetic repairer', scope_summary: 'Sand, fill and repaint the rear bumper scratch.',
    total_price_cents, currency: 'AUD', status: 'issued', expires_at: later(24), starts_at: '2027-01-08T00:00:00Z', ends_at: '2027-01-08T04:00:00Z', technician, price_reason, far_above_estimate,
  });
  const quotes = [
    quote(1, 'New Panel Studio', 48000, { rating_average: null, rating_count: 0, jobs_completed: 0, next_available: null }),
    quote(2, 'Experienced Paint Co', 56500, { rating_average: 4.8, rating_count: 12, jobs_completed: 34, next_available: '2027-01-07' }, 'The dent runs into the back door.'),
    quote(3, 'Unverified Details Repairs', 61000, { rating_average: 9, rating_count: 3, jobs_completed: 5, next_available: null }, 'New paint and a new trim are needed.', true),
  ];
  // Each quote asks whether its chat is on. It is off here.
  await page.route('**/api/v1/care/journey/' + id + '/messages?*', route => route.fulfill({ headers: { 'X-Skycar-Account': account }, json: { data: { enabled: false } } }));
  await page.route('**/api/v1/care/journey/' + id, route => route.fulfill({
    json: { data: { id, kind: 'guest', state: 'quotes_ready', revision: 1,
      request: { vehicle: 'Synthetic Mazda 3', service: 'repair', description: 'Scratch on the rear bumper', created_at: later(-2) },
      details: { suburb: 'Adelaide', postcode: '5000' }, quotes, selected_quote_id: null, appointment: null,
      events: [], photos: [], completion_photos: [], completion_review: { state: null } } },
    headers: { 'X-Skycar-Account': account },
  }));
  await page.goto(origin + '/care/journey/' + id);
  const card = name => page.getByRole('article', { name: 'Quote from ' + name });
  const experienced = card('Experienced Paint Co');
  await experienced.getByText('12 verified reviews').waitFor();
  await experienced.getByText('34 jobs completed').waitFor();
  await experienced.getByText(/^Thu,? 7 Jan$/).waitFor();
  assert.match(await experienced.locator('.technician-facts').innerText(), /4\.8/);
  await card('New Panel Studio').getByText('No reviews yet').waitFor();
  await card('New Panel Studio').getByText('New to Skycar').waitFor();
  await experienced.getByText('The dent runs into the back door.').waitFor();
  assert.equal(await card('New Panel Studio').getByText('Why the price differs from the AI estimate').count(), 0, 'a confirmed price needs no reason');
  const unverified = card('Unverified Details Repairs');
  await unverified.getByText('Well above the AI estimate').waitFor();
  await unverified.getByText('New paint and a new trim are needed.').waitFor();
  assert.equal(await experienced.getByText('Well above the AI estimate').count(), 0);
  assert.equal(await unverified.locator('.technician-facts').count(), 0, 'details that fail checks are left out');
  await unverified.getByRole('button', { name: 'Choose a time →' }).waitFor();
  assert.equal(await experienced.getByRole('link', { name: 'Profile and reviews for Experienced Paint Co' }).getAttribute('href'),
    '/care/technicians/21111111-1111-4111-8111-111111111111/reviews');
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (screenshots && width !== 320) await page.locator('.journey-section').first().screenshot({ path: `${screenshots}/quotes-${width}.png` });
  }
  await experienced.getByRole('button', { name: 'Choose a time →' }).click();
  await page.getByRole('heading', { name: /^Experienced Paint Co · \$565\.00 total/ }).waitFor();
  console.log('PASS: quotes show rating, jobs and next free day; choosing a quote is unchanged');
}
