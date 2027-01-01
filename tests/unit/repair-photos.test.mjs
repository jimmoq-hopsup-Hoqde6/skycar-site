import assert from 'node:assert/strict';
import test from 'node:test';
import { isCleanJpeg, readRepairGallery, readRepairShare } from '../../src/domain/care/repair-photos.mjs';

const picture = '11111111-1111-4111-8111-111111111111';
test('only verified pictures and known parts reach a public page', () => {
  assert.deepEqual(readRepairGallery({ total: 3, repairs: [{ picture, part: 'Door', customer: 'private' }, { picture, part: 'Typed by someone' }, { picture: '../x', part: 'Door' }] }), { total: 3, repairs: [{ picture, part: 'Door' }] });
  for (const value of [null, {}, { total: 1, repairs: [] }, { total: '1', repairs: [{ picture, part: 'Door' }] }]) assert.equal(readRepairGallery(value), undefined);
});
test('the customer is asked only when a repair can be shared, and can always take it back', () => {
  assert.equal(readRepairShare({ expert: 'A', possible: false, status: 'private' }), undefined);
  assert.deepEqual(readRepairShare({ expert: 'A', possible: true, status: 'private' }), { expert: 'A', status: 'private' });
  assert.deepEqual(readRepairShare({ expert: 'A', possible: false, status: 'shown' }), { expert: 'A', status: 'shown' });
  assert.equal(readRepairShare({ expert: 'A', possible: true, status: 'public' }), undefined);
});
test('copies must be JPEGs without hidden camera details', () => {
  const jpeg = (...extra) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), ...extra, Buffer.alloc(200)]);
  assert.equal(isCleanJpeg(jpeg()), true);
  assert.equal(isCleanJpeg(jpeg(Buffer.from('Exif\0\0'))), false);
  assert.equal(isCleanJpeg(Buffer.alloc(300)), false);
  assert.equal(isCleanJpeg(Buffer.concat([jpeg(), Buffer.alloc(900_000)])), false);
});
