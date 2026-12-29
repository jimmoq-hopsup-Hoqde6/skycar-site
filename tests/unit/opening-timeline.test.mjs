import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const timeline = readFileSync(new URL('../../src/features/opening/timeline.ts', import.meta.url), 'utf8');
const sound = readFileSync(new URL('../../scripts/sounds/make-signature.py', import.meta.url), 'utf8');

test('the light and the sound are made for the same moments', () => {
  const logo = Number(timeline.match(/logo: ([\d.]+)/)[1]), words = timeline.match(/words: \[([^\]]+)/)[1].split(',').map(Number);
  assert.equal(Number(sound.match(/^HIT=([\d.]+)/m)[1]), logo);
  const notes = [...sound.matchAll(/\((?:E4|B4|Fs5)\*2,([\d.]+),/g)].map(match => Number(match[1]));
  assert.deepEqual(notes, words);
});
