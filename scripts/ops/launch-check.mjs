// Checks the live site's settings before launch: node scripts/ops/launch-check.mjs
// Run it where the production settings are loaded. It prints setting names and advice, never values.
import { pathToFileURL } from 'node:url';
import { readInvoiceSettings } from '../../src/domain/care/invoice.mjs';
import { readBusiness } from '../../src/domain/legal/business.mjs';

const https = value => { try { const url = new URL(value); return url.protocol === 'https:' && url.origin === value; } catch { return false; } };

/** @returns {{ name: string, ok: boolean, fix: string }[]} */
export function launchChecks(env) {
  const has = (name, pattern) => pattern.test(env[name]?.trim() ?? '');
  const check = (name, ok, fix) => ({ name, ok: Boolean(ok), fix });
  return [
    check('SKYCAR_ENV', env.SKYCAR_ENV === 'production', 'Set to production. Unset means demo, which shows sample technicians.'),
    check('SKYCAR_APP_ORIGIN', https(env.SKYCAR_APP_ORIGIN), 'Set to the live address: https, no trailing slash.'),
    check('SKYCAR_PUBLIC_URL', https(env.SKYCAR_PUBLIC_URL) && env.SKYCAR_PUBLIC_URL === env.SKYCAR_APP_ORIGIN, 'Must match SKYCAR_APP_ORIGIN, so email links open the live site.'),
    check('FEATURE_CARE', env.FEATURE_CARE === 'true', 'Set to true.'),
    check('FEATURE_GARAGE', env.FEATURE_GARAGE === 'true', 'Set to true.'),
    check('FEATURE_ACCOUNTS', env.FEATURE_ACCOUNTS === 'true', 'Set to true, last of all, after the steps in docs/ACCOUNTS.md.'),
    check('FEATURE_STAFF_TWO_STEP', env.FEATURE_STAFF_TWO_STEP === 'true', 'Set to true once every staff member has set up their phone (docs/STAFF_SIGN_IN.md).'),
    check('NEXT_PUBLIC_SUPABASE_URL', https(env.NEXT_PUBLIC_SUPABASE_URL) && !env.NEXT_PUBLIC_SUPABASE_URL.includes('oelorquxkddvilopmibh'), 'Use the live database, not the test one.'),
    check('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', has('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', /^\S{20,}$/), 'Copy from the live Supabase project.'),
    check('SUPABASE_SECRET_KEY', has('SUPABASE_SECRET_KEY', /^\S{20,}$/), 'Copy from the live Supabase project.'),
    check('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', has('NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', /^pk_live_/), 'Use the live key.'),
    check('STRIPE_SECRET_KEY', has('STRIPE_SECRET_KEY', /^(sk|rk)_live_/), 'Use the live key.'),
    check('STRIPE_WEBHOOK_SECRET', has('STRIPE_WEBHOOK_SECRET', /^whsec_/), 'Create the live webhook for /api/v1/stripe/webhook.'),
    check('STRIPE_CONNECT_WEBHOOK_SECRET', has('STRIPE_CONNECT_WEBHOOK_SECRET', /^whsec_/), 'Create the live connected-accounts webhook for /api/v1/stripe/connect-webhook.'),
    check('NOTIFICATIONS_EMAIL', env.NOTIFICATIONS_EMAIL === 'on', 'Set to on, or nobody is told about quotes and bookings.'),
    check('RESEND_API_KEY', has('RESEND_API_KEY', /^re_/), 'Create a sending key in Resend.'),
    check('NOTIFICATIONS_STAFF_EMAIL', has('NOTIFICATIONS_STAFF_EMAIL', /^[^\s@]+@[^\s@]+\.[^\s@]+$/), 'Set the inbox that gets staff alerts.'),
    check('CRON_SECRET', has('CRON_SECRET', /^\S{32,}$/), 'Set 32 or more random characters, or failed emails are not retried.'),
    check('SKYCAR_SUPPORT_PHONE', has('SKYCAR_SUPPORT_PHONE', /^\+?[0-9][0-9 ()-]{6,}$/), 'Set the number customers can call.'),
    check('Legal pages', !readBusiness(env).draft, 'Set SKYCAR_LEGAL_NAME, SKYCAR_ABN and SKYCAR_LEGAL_EFFECTIVE_DATE once the wording is approved.'),
    check('SKYCAR_BUSINESS_ADDRESS', has('SKYCAR_BUSINESS_ADDRESS', /\S{3,}/), 'Set the business address. A written guarantee must show it.'),
    check('INVOICES', readInvoiceSettings(env), 'Set INVOICES=on and SKYCAR_GST_REGISTERED to yes or no once the accountant has agreed the wording (docs/INVOICES.md).'),
    check('QUOTING_SERVICE_URL', https(env.QUOTING_SERVICE_URL) && has('QUOTING_SERVICE_KEY', /^\S{32,}$/), 'Set the address and QUOTING_SERVICE_KEY, or customers see no AI estimate.'),
  ];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const checks = launchChecks(process.env), failed = checks.filter(item => !item.ok);
  for (const { name, ok, fix } of checks) console.log(ok ? `ok    ${name}` : `FIX   ${name}: ${fix}`);
  console.log(failed.length ? `\n${failed.length} of ${checks.length} settings need fixing.` : '\nAll settings are ready.');
  process.exitCode = failed.length ? 1 : 0;
}
