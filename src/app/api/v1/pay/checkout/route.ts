// Opens the payment form for a payment link, or checks the payment after it (docs/PAYER_LINKS.md).
import { appOrigin, commandBody, journeyBoundary, journeyJson } from '@/server/care/journey/http';
import { confirmPayerReturn, payerCheckout } from '@/server/care/payer-links';

export const runtime = 'nodejs';
export const POST = (request: Request) => journeyBoundary(async () => journeyJson(await payerCheckout((await commandBody(request)).token, appOrigin(request))));
export const GET = (request: Request) => journeyBoundary(async () => journeyJson(await confirmPayerReturn(new URL(request.url).searchParams.get('session') ?? '')));
