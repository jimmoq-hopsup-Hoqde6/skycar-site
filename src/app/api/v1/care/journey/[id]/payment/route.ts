// Customer payment for a confirmed booking (#54): GET shows what is due, POST starts embedded checkout.
import { journeyAccess } from '@/server/care/journey/repository';
import { journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { paymentsEnabled, paymentConfig, paymentDependencies, publicUrl } from '@/server/payments/config';
import { paymentStatus, startCheckout, PaymentError } from '@/server/payments/payment-service.mjs';
import { StripeError } from '@/server/payments/stripe.mjs';
import { isTrustedWriteOrigin } from '@/server/http/request-origin.mjs';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

function mapError(error: unknown): never {
  if (error instanceof PaymentError) {
    const code = error.code === 'NOT_FOUND' ? 'NOT_FOUND' : ['ALREADY_PAID', 'NOT_DUE', 'PAYOUTS_NOT_READY', 'PAYMENT_PROCESSING'].includes(error.code) ? 'INVALID_TRANSITION' : 'UNAVAILABLE';
    throw new JourneyError(code);
  }
  if (error instanceof StripeError) throw new JourneyError('UNAVAILABLE');
  throw error;
}

export async function GET(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const access = await journeyAccess(request, (await params).id);
    if (!paymentsEnabled()) return journeyJson({ status: 'disabled' }, 200, access.account);
    try {
      return journeyJson({ ...(await paymentStatus({ store: paymentDependencies().store, journeyId: access.id, config: paymentConfig() })), publishable_key: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY }, 200, access.account);
    } catch (error) { mapError(error); }
  });
}

export async function POST(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    if (!isTrustedWriteOrigin(request)) throw new JourneyError('VALIDATION_FAILED');
    const access = await journeyAccess(request, (await params).id);
    if (!paymentsEnabled()) throw new JourneyError('UNAVAILABLE');
    try {
      const result = await startCheckout({
        ...paymentDependencies(), journeyId: access.id, config: paymentConfig(),
        returnUrl: `${publicUrl(`/care/journey/${access.id}`)}?payment=done`,
      });
      return journeyJson({ client_secret: result.clientSecret }, 200, access.account);
    } catch (error) { mapError(error); }
  });
}
