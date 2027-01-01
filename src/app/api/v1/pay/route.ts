// What a payment link pays for (docs/PAYER_LINKS.md). The token comes in the body, so it never reaches a log.
import { commandBody, journeyBoundary, journeyJson } from '@/server/care/journey/http';
import { viewPayerLink } from '@/server/care/payer-links';

export const runtime = 'nodejs';
export const POST = (request: Request) => journeyBoundary(async () => journeyJson(await viewPayerLink((await commandBody(request)).token)));
