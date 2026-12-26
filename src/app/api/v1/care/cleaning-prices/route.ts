import { carSize } from '@/domain/care/cleaning.mjs';
import { isPostcodeShape } from '@/domain/care/coverage';
import { cleaningOffers, cleaningPricesOn } from '@/server/care/cleaning';
import { ApiFault, API_ROUTE_TEMPLATES, withApiBoundary } from '@/server/http/api-boundary.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Cleaning prices in one area for one car size, before the customer gives any details. */
export async function GET(request: Request) {
  return withApiBoundary(request, API_ROUTE_TEMPLATES.careCleaningPrices, async () => {
    if (!cleaningPricesOn()) throw new ApiFault('NOT_FOUND', 404, 'Cleaning prices aren’t available.');
    const query = new URL(request.url).searchParams, postcode = query.get('postcode'), size = query.get('size') ?? '';
    if (!isPostcodeShape(postcode) || !carSize(size)) throw new ApiFault('VALIDATION_FAILED', 400, 'Check the postcode and car size.');
    try { return { offers: await cleaningOffers(postcode, size) }; }
    catch { throw new ApiFault('UNAVAILABLE', 503, 'We couldn’t load the prices. Please try again.'); }
  });
}
