// Stripe webhook (#54). Verifies the signature on the raw body, records each event once, then applies it.
import { paymentDependencies } from '@/server/payments/config';
import { handleStripeEvent } from '@/server/payments/payment-service.mjs';
import { verifyStripeWebhook, StripeError } from '@/server/payments/stripe.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (process.env.PAYMENTS_STRIPE !== 'on' || !secret || !process.env.STRIPE_SECRET_KEY) return json({ error: { code: 'UNAVAILABLE' } }, 503);
  const length = Number(request.headers.get('content-length') ?? '0');
  if (length > 512 * 1024) return json({ error: { code: 'PAYLOAD_TOO_LARGE' } }, 413);
  const raw = await request.text();
  if (raw.length > 512 * 1024) return json({ error: { code: 'PAYLOAD_TOO_LARGE' } }, 413);
  let event;
  try {
    event = verifyStripeWebhook(raw, request.headers.get('stripe-signature'), secret);
  } catch (error) {
    return json({ error: { code: error instanceof StripeError ? error.code : 'WEBHOOK_SIGNATURE_INVALID' } }, 400);
  }
  try {
    const outcome = await handleStripeEvent({ store: paymentDependencies().store, event });
    if (outcome === 'amount_mismatch' || outcome === 'unknown_session') console.warn(JSON.stringify({ event: 'stripe_webhook_attention', outcome, type: event.type }));
    return json({ received: true, outcome });
  } catch {
    // Not recorded as handled, so Stripe retries it.
    console.warn(JSON.stringify({ event: 'stripe_webhook_failed', type: event.type }));
    return json({ error: { code: 'UNAVAILABLE' } }, 503);
  }
}
