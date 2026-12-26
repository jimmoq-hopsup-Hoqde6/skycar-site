import assert from 'node:assert/strict';
import test from 'node:test';
import { ALL_SITE_NEEDS, siteNeeds } from '../../src/domain/care/site-needs.mjs';

test('every job needs an off-street spot and power; only cleaning needs water', () => {
  const repair = siteNeeds('repair').join(' '), cleaning = siteNeeds('cleaning').join(' ');
  for (const list of [repair, cleaning, ALL_SITE_NEEDS.join(' ')]) { assert.match(list, /off-street/i); assert.match(list, /within 20 metres/); }
  assert.doesNotMatch(repair, /water/);
  assert.match(cleaning, /water tap/);
  assert.match(ALL_SITE_NEEDS.join(' '), /water tap.*cleaning and detailing only/);
});
