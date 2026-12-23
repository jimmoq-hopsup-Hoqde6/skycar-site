import test from 'node:test';
import assert from 'node:assert/strict';
import { aftercareCover, readAftercare, warrantyOffered } from '../../src/domain/care/aftercare.mjs';

test('the warranty is hidden until it is switched on and the business can be named with an address', () => {
  const ready = { FEATURE_REPAIR_WARRANTY: 'true', SKYCAR_LEGAL_NAME: 'Example Pty Ltd', SKYCAR_BUSINESS_ADDRESS: '1 Example Street, Adelaide SA 5000' };
  assert.equal(warrantyOffered(ready), true);
  assert.equal(warrantyOffered({}), false);
  for (const name of Object.keys(ready)) assert.equal(warrantyOffered({ ...ready, [name]: ' ' }), false, name);
});

test('the guarantee comes first, then the warranty, then neither', () => {
  const dates = { guarantee_until: '2027-01-08T00:00:00Z', warranty_until: '2029-01-01T00:00:00Z' }, at = value => Date.parse(value);
  assert.equal(aftercareCover(dates, at('2027-01-07T23:59:59Z')), 'guarantee');
  assert.equal(aftercareCover(dates, at('2027-01-08T00:00:00Z')), 'warranty');
  assert.equal(aftercareCover(dates, at('2029-01-01T00:00:00Z')), 'ended');
  assert.equal(aftercareCover({ ...dates, warranty_until: null }, at('2027-01-08T00:00:00Z')), 'ended');
});

test('unreadable dates promise nothing', () => {
  for (const value of [undefined, null, {}, { guarantee_until: 'soon' }]) assert.equal(readAftercare(value), null);
  assert.deepEqual(readAftercare({ guarantee_until: '2027-01-08T00:00:00Z', warranty_until: 'later' }), { guarantee_until: '2027-01-08T00:00:00Z', warranty_until: null });
});
