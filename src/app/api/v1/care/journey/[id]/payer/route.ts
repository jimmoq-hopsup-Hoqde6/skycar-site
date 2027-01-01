// The customer asks someone else to pay for their booking, or takes that back (docs/PAYER_LINKS.md).
import { commandBody, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { journeyAccess } from '@/server/care/journey/repository';
import { createPayerLink, endPayerLink } from '@/server/care/payer-links';
import { isTrustedWriteOrigin } from '@/server/http/request-origin.mjs';

export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };
export const POST = (request: Request, { params }: Context) => journeyBoundary(async () => {
  const body = await commandBody(request), access = await journeyAccess(request, (await params).id);
  return journeyJson(await createPayerLink(access, body), 200, access.account);
});
export const DELETE = (request: Request, { params }: Context) => journeyBoundary(async () => {
  if (!isTrustedWriteOrigin(request)) throw new JourneyError('CSRF_FAILED');
  const access = await journeyAccess(request, (await params).id);
  return journeyJson(await endPayerLink(access), 200, access.account);
});
