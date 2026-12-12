import assert from 'node:assert/strict';

export async function verifyTechnicianRating(page, origin, id) {
  const expert = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  let eligible = false,
    submitted = false,
    writes = 0;
  await page.route('**/api/v1/care/journey/' + id + '/review', (route) => {
    if (route.request().method() === 'POST') {
      assert.deepEqual(route.request().postDataJSON(), {
        stars: 4,
        comment: 'Careful paint match.',
        account: 'guest:' + id,
      });
      submitted = true;
      writes++;
    }
    return route.fulfill({
      json: { data: { expert: 'Mazda QA technician', expert_id: expert, eligible, submitted } },
      headers: { 'X-Skycar-Account': 'guest:' + id },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin + '/care/journey/' + id + '/review');
  await page.getByText('Reviews open once you and the technician have confirmed the work.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Publish review' }).count(), 0);
  eligible = true;
  await page.reload();
  const publish = page.getByRole('button', { name: 'Publish review' });
  await publish.waitFor();
  assert.equal(await publish.isDisabled(), true);
  await page.getByRole('radio', { name: '4 stars' }).check();
  await page.getByText('Very good', { exact: true }).waitFor();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('Public review (optional)').fill('Careful paint match.');
  await publish.click();
  await page.getByText('Your verified booking review is published.').waitFor();
  assert.equal(
    await page.getByRole('link', { name: 'View technician reviews' }).getAttribute('href'),
    '/care/technicians/' + expert + '/reviews',
  );
  await page.reload();
  await page.getByText('Your verified booking review is published.').waitFor();
  assert.equal(writes, 1);
  console.log('PASS: eligible customer can publish one verified review while the transfer is pending');
}
