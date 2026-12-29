import assert from 'node:assert/strict';
import test from 'node:test';
import {availabilityReadSettled} from '../ui/support/availability-browser.mjs';

function toolbar(text, writePending = false) {
  return {
    refresh: {disabled: writePending},
    querySelector(selector) {
      assert.equal(selector, '.technician-toolbar [role="status"]');
      return text === null ? null : {textContent: text};
    },
  };
}

test('revalidation waits for its own status, including absence and failed verification', () => {
  assert.equal(availabilityReadSettled(toolbar(null)), false);
  assert.equal(availabilityReadSettled(toolbar('Checking your saved hours…')), false);
  assert.equal(availabilityReadSettled(toolbar('Up to date')), true);
  assert.equal(availabilityReadSettled(toolbar('')), true);
});

test('a pending write cannot deadlock the fixture waiting for a finished revalidation', () => {
  const duringRead = toolbar('Checking your saved hours…', true);
  assert.equal(duringRead.refresh.disabled, true);
  assert.equal(availabilityReadSettled(duringRead), false);
  const afterRead = toolbar('Up to date', true);
  assert.equal(afterRead.refresh.disabled, true, 'PUT is still deliberately held by the fixture');
  assert.equal(availabilityReadSettled(afterRead), true, 'GET can finish before the held PUT is released');
});
