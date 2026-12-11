import 'server-only';
// Minimal Stripe REST client for Care checkout (#54). Server only: uses STRIPE_SECRET_KEY.
import { getPublicEnvironment } from '@/server/env';
import { stripeSecretKey, stripeForm } from './stripe-core.mjs';

export class StripeRequestError extends Error {
  constructor(readonly status: number) { super(`Stripe request failed (${status})`); }
}

type CheckoutSession = { id: string; client_secret?: string | null; status?: string | null; [key: string]: unknown };

async function stripe<T>(method: 'GET' | 'POST', path: string, params?: Record<string, unknown>, idempotencyKey?: string): Promise<T> {
  const key = stripeSecretKey(process.env.STRIPE_SECRET_KEY, getPublicEnvironment());
  const body = params ? stripeForm(params) : undefined;
  const response = await fetch(`https://api.stripe.com/v1/${path}${method === 'GET' && body ? `?${body}` : ''}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: method === 'POST' ? body : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new StripeRequestError(response.status);
  return response.json() as Promise<T>;
}

// An embedded Checkout Session for one Care payment. Card, Apple Pay and Google Pay come from the
// payment methods switched on in the Stripe dashboard (no payment_method_types here).
export function createCareCheckoutSession(input: {
  paymentId: string; journeyId: string; amountCents: number; description: string; returnUrl: string; customerEmail?: string;
}) {
  return stripe<CheckoutSession>('POST', 'checkout/sessions', {
    mode: 'payment',
    ui_mode: 'embedded',
    return_url: input.returnUrl,
    client_reference_id: input.journeyId,
    customer_email: input.customerEmail,
    line_items: [{
      quantity: 1,
      price_data: { currency: 'aud', unit_amount: input.amountCents, product_data: { name: input.description.slice(0, 250) } },
    }],
    metadata: { skycar_payment_id: input.paymentId, skycar_journey_id: input.journeyId },
    payment_intent_data: { metadata: { skycar_payment_id: input.paymentId, skycar_journey_id: input.journeyId } },
  }, `care-checkout:${input.paymentId}:${crypto.randomUUID()}`);
}

export function retrieveCheckoutSession(id: string) {
  return stripe<CheckoutSession>('GET', `checkout/sessions/${encodeURIComponent(id)}`);
}

// Best effort: an open session the customer abandoned should not be payable alongside a new one.
export async function expireCheckoutSession(id: string) {
  try { await stripe<CheckoutSession>('POST', `checkout/sessions/${encodeURIComponent(id)}/expire`); } catch { /* already complete or expired */ }
}
