// Payment settings (#54). Off unless PAYMENTS_STRIPE=on and every key is present.
import 'server-only';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createStripeClient } from './stripe.mjs';
import { supabasePaymentStore } from './payment-store.mjs';

export function paymentsEnabled() {
  return process.env.PAYMENTS_STRIPE === 'on'
    && Boolean(process.env.STRIPE_SECRET_KEY)
    && Boolean(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)
    && Boolean(process.env.SKYCAR_PUBLIC_URL);
}

export function paymentConfig() {
  const feeBps = Number(process.env.PAYMENTS_FEE_BPS ?? '1500');
  const configured = process.env.PAYMENTS_FEE_MODE;
  const mode = configured === 'customer_fee' || configured === 'commission' ? configured : 'included';
  return { feeBps, mode } as const;
}

export function publicUrl(path: string) {
  return new URL(path, process.env.SKYCAR_PUBLIC_URL).toString();
}

export function paymentDependencies() {
  return {
    stripe: createStripeClient({ secretKey: process.env.STRIPE_SECRET_KEY ?? '' }),
    store: supabasePaymentStore(createSupabaseTrustedServerClient()),
  };
}
