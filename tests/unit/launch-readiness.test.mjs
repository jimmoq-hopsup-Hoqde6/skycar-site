import test from 'node:test';
import assert from 'node:assert/strict';
import { readAbn, readBusiness, readEffectiveDate } from '../../src/domain/legal/business.mjs';
import { launchChecks } from '../../scripts/ops/launch-check.mjs';

// 51 824 753 556 is the ATO's published example ABN.
const legal = { SKYCAR_LEGAL_NAME: 'Example Pty Ltd', SKYCAR_ABN: '51 824 753 556', SKYCAR_LEGAL_EFFECTIVE_DATE: '2027-01-15' };
const live = {
  ...legal, SKYCAR_ENV: 'production', SKYCAR_APP_ORIGIN: 'https://app.example', SKYCAR_PUBLIC_URL: 'https://app.example', FEATURE_CARE: 'true', FEATURE_GARAGE: 'true', FEATURE_ACCOUNTS: 'true', FEATURE_STAFF_TWO_STEP: 'true',
  NEXT_PUBLIC_SUPABASE_URL: 'https://live.supabase.example', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'p'.repeat(30), SUPABASE_SECRET_KEY: 's'.repeat(30),
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_live_x', STRIPE_SECRET_KEY: 'sk_live_x', STRIPE_WEBHOOK_SECRET: 'whsec_x', STRIPE_CONNECT_WEBHOOK_SECRET: 'whsec_y',
  NOTIFICATIONS_EMAIL: 'on', RESEND_API_KEY: 're_x', NOTIFICATIONS_STAFF_EMAIL: 'staff@example.com', CRON_SECRET: 'c'.repeat(32), SKYCAR_SUPPORT_PHONE: '08 5550 0000', SKYCAR_BUSINESS_ADDRESS: '1 Example Street, Adelaide SA 5000',
  INVOICES: 'on', SKYCAR_GST_REGISTERED: 'yes',
  QUOTING_SERVICE_URL: 'https://quotes.example', QUOTING_SERVICE_KEY: 'q'.repeat(40),
};
const failing = env => launchChecks(env).filter(item => !item.ok).map(item => item.name);

test('ABN and date are checked, not just shown', () => {
  assert.equal(readAbn('51824753556'), '51 824 753 556');
  for (const bad of [undefined, '', '51 824 753 557', '123', '00 000 000 000']) assert.equal(readAbn(bad), null, String(bad));
  assert.equal(readEffectiveDate('2027-01-15'), '2027-01-15');
  for (const bad of [undefined, '15/01/2027', '2027-02-30', '2027-13-01']) assert.equal(readEffectiveDate(bad), null, String(bad));
});

test('legal pages stay a draft until name, ABN and date are all set', () => {
  assert.equal(readBusiness(legal).draft, false);
  for (const name of Object.keys(legal)) assert.equal(readBusiness({ ...legal, [name]: '' }).draft, true, name);
});

test('launch check passes only with live settings', () => {
  assert.deepEqual(failing(live), []);
  assert.equal(failing({}).length, launchChecks({}).length);
  assert.deepEqual(failing({ ...live, SKYCAR_ENV: undefined }), ['SKYCAR_ENV']);
  assert.deepEqual(failing({ ...live, STRIPE_SECRET_KEY: 'sk_test_x' }), ['STRIPE_SECRET_KEY']);
  assert.deepEqual(failing({ ...live, NEXT_PUBLIC_SUPABASE_URL: 'https://oelorquxkddvilopmibh.supabase.co' }), ['NEXT_PUBLIC_SUPABASE_URL']);
  assert.deepEqual(failing({ ...live, SKYCAR_PUBLIC_URL: 'https://other.example' }), ['SKYCAR_PUBLIC_URL']);
});
