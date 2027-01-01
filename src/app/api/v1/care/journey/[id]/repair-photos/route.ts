import { commandBody, journeyBoundary, JourneyError, journeyJson } from '@/server/care/journey/http';
import { journeyAccess } from '@/server/care/journey/repository';
import { setRepairShare } from '@/server/care/repair-photos';

export const runtime = 'nodejs';
/** The customer's yes to showing the repair on the technician's profile, or taking it back. */
export const POST = (request: Request, { params }: { params: Promise<{ id: string }> }) => journeyBoundary(async () => {
  const access = await journeyAccess(request, (await params).id), body = await commandBody(request);
  if (typeof body.allow !== 'boolean' || Object.keys(body).length !== 2) throw new JourneyError('VALIDATION_FAILED');
  // As for a rating, a technician signed in on the customer's phone can't say yes. Taking it back always works.
  if (access.admin || (body.allow && access.privilegedReviewer) || body.account !== access.account) throw new JourneyError('NOT_FOUND');
  return journeyJson(await setRepairShare(access, body.allow), 200, access.account);
});
