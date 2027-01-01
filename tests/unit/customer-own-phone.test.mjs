// A customer's phone can also be signed in as a technician, such as an owner trying both sides. Whoever sent the request stays its
// customer there: they must be able to agree on a time, write, pay and cancel. Only ratings are refused, so nobody rates themselves,
// and saying yes to showing the repair on a profile, so nobody says yes for the customer.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../../src/app/api/v1/care/journey/[id]/', import.meta.url);

test('a technician login on the customer’s phone only stops ratings and a yes to showing the repair', async () => {
  const files = (await readdir(root, { recursive: true })).filter(name => name.endsWith('route.ts'));
  assert.ok(files.length > 10);
  const refusing = [];
  for (const name of files) if ((await readFile(new URL(name, root), 'utf8')).includes('privilegedReviewer')) refusing.push(name);
  assert.deepEqual(refusing.sort(), ['repair-photos/route.ts', 'review/google/route.ts', 'review/route.ts', 'saved-technician/route.ts']);
  assert.doesNotMatch(await readFile(new URL('../../src/server/care/cleaning.ts', import.meta.url), 'utf8'), /privilegedReviewer/);
});
