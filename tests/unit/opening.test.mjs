import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { outlines, pointAlong } from '../../src/features/opening/logo-path.ts';

const logo = readFileSync(new URL('../../src/components/skycar-logo.tsx', import.meta.url), 'utf8');
const path = name => logo.match(new RegExp(`${name} = "([^"]+)"`))[1];

test('the logo artwork becomes one mark and six letters with their holes', () => {
  assert.equal(outlines(path('MARK_PATH')).length, 1);
  assert.equal(outlines(path('WORD_PATH')).length, 8); // S K Y C A R, plus the holes in A and R.
});

test('the light goes once around and ends where it began', () => {
  const mark = outlines(path('MARK_PATH'))[0], start = pointAlong(mark, 0), end = pointAlong(mark, 1);
  assert.ok(Math.hypot(start.x - end.x, start.y - end.y) < 1e-6);
});

test('an unknown drawing command is refused', () => assert.throws(() => outlines('M0 0C1 1 2 2 3 3Z'), /Unsupported/));
