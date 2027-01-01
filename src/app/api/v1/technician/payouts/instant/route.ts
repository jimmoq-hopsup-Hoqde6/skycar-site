// Instant payouts (D-054): what a technician can take now, taking it, and their Stripe page for adding a debit card.
import { ApiFault, API_ROUTE_TEMPLATES, apiResult, withApiBoundary } from '@/server/http/api-boundary.mjs';
import { isTrustedWriteOrigin } from '@/server/http/request-origin.mjs';
import { readInstant, takeInstant, technicianStripeLink } from '@/server/care/instant-payouts';
import { PayoutError } from '@/server/care/payouts';
import { sessionAccess } from '@/server/technician/repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Stripe is asked several times in a row.
export const maxDuration = 60;

const errors: Record<string, [number, string]> = {
  VALIDATION_FAILED: [400, 'Refresh the page and try again.'],
  CSRF_FAILED: [403, 'Open your Payouts page in Skycar and try again.'],
  FORBIDDEN: [403, 'An active, linked technician account is required.'],
  NOT_READY: [409, 'Finish your payout setup with Stripe first.'],
  SWITCHED_OFF: [409, 'Instant payouts aren’t available right now. Your money goes to your bank as normal.'],
};
function fault(error: unknown): never {
  if (error instanceof ApiFault) throw error;
  if (error instanceof PayoutError && Object.hasOwn(errors, error.code)) throw new ApiFault(error.code, ...errors[error.code]);
  throw new ApiFault('PAYOUTS_UNAVAILABLE', 503, 'Instant payouts could not be checked. Please try again.');
}
async function boundary(request: Request, action: (actor: string) => Promise<unknown>) {
  const response = await withApiBoundary(request, API_ROUTE_TEMPLATES.technicianInstantPayouts, async () => {
    const { actor } = await sessionAccess();
    try { return apiResult(await action(actor)); } catch (error) { fault(error); }
  });
  response.headers.set('Vary', 'Cookie');
  return response;
}

export const GET = (request: Request) => boundary(request, readInstant);
export const POST = (request: Request) => boundary(request, async actor => {
  if (!isTrustedWriteOrigin(request)) throw new PayoutError('CSRF_FAILED');
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') throw new PayoutError('VALIDATION_FAILED');
  if (body.open === 'stripe' && Object.keys(body).length === 1) return technicianStripeLink(actor);
  const { id, gross_cents, fee_cents } = body;
  if (Object.keys(body).length !== 3 || typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
    || ![gross_cents, fee_cents].every(Number.isSafeInteger)) throw new PayoutError('VALIDATION_FAILED');
  return takeInstant(actor, { id, gross_cents: gross_cents as number, fee_cents: fee_cents as number });
});
