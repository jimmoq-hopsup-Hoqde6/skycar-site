import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { logoField, outlines, pointAlong } from '../../src/features/opening/logo-field.ts';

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

test('the distance map is negative inside a shape and positive outside', () => {
  const square = outlines('M2 2H8V8H2Z')[0], field = logoField(square, [square], { x: 0, y: 0, width: 10, height: 10 }, 1);
  const at = (x, y) => field.data[(y * 10 + x) * 4];
  assert.equal(at(5, 5), -2.5); assert.equal(at(0, 5), 1.5); assert.equal(field.data[(5 * 10 + 5) * 4 + 3], -2.5);
});

test('an unknown drawing command is refused', () => assert.throws(() => outlines('M0 0C1 1 2 2 3 3Z'), /Unsupported/));
