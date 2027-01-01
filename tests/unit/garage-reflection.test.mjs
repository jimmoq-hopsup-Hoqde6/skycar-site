import test from 'node:test';
import assert from 'node:assert/strict';
import { floorLine, reflection } from '../../src/domain/garage/reflection.mjs';

const width = 100, height = 80;
/** A car seen at an angle: a body, and wheels that stand at 55 on the left, 60 in front and 53 on the right. */
function picture(solid = (x, y) => (x >= 10 && x < 90 && y >= 20 && y < 40) || (x >= 14 && x < 20 && y <= 55 && y > 30) || (x >= 45 && x < 55 && y <= 60 && y > 30) || (x >= 80 && x < 86 && y <= 53 && y > 30)) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (solid(x, y)) data.set([200, 210, 220, 255], (y * width + x) * 4);
  return data;
}
const alpha = (data, x, y) => data[(y * width + x) * 4 + 3];

test('the floor runs along the wheels, each at its own height', () => {
  const floor = floorLine(picture(), width, height);
  for (const [x, y] of [[16, 55], [50, 60], [84, 53]]) assert.ok(Math.abs(floor[x] - y) < 1.5, `${x}: ${floor[x]}`);
  assert.ok(floor[95] < floor[84] && floor[2] < floor[16], 'it goes straight on past the outer wheels');
});

test('the reflection starts under each wheel, fades out and never covers the car', () => {
  const car = picture(), mirrored = reflection(car, width, height);
  assert.ok(alpha(mirrored, 50, 61) > 40 && alpha(mirrored, 84, 56) > 40);
  assert.ok(alpha(mirrored, 50, 61) > alpha(mirrored, 50, 68) && alpha(mirrored, 50, 68) > 0);
  assert.equal(alpha(mirrored, 50, 79), 0);
  for (let i = 3; i < car.length; i += 4) assert.ok(!(car[i] && mirrored[i]));
  assert.deepEqual([...mirrored.slice((61 * width + 50) * 4, (61 * width + 50) * 4 + 3)], [200, 210, 220], 'the colour stays the same');
});

test('no reflection for a picture without a see-through background, or without a car', () => {
  assert.equal(reflection(picture(() => true), width, height), null);
  assert.equal(reflection(picture(() => false), width, height), null);
});
