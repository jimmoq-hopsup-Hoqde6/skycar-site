import { journeyAccess } from '@/server/care/journey/repository';
import { commandBody, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';

/** The customer opened Google from the app, so they aren't reminded by email. Skycar can't see whether they wrote a review. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return journeyBoundary(async () => {
    const a = await journeyAccess(request, (await params).id);
    const body = await commandBody(request);
    if (a.privilegedReviewer || body.account !== a.account) throw new JourneyError('NOT_FOUND');
    if (Object.keys(body).length !== 1) throw new JourneyError('VALIDATION_FAILED');
    const { error } = await a.db.rpc('care_google_review_mark', { p_journey: a.id, p_mark: 'opened' });
    if (error) throw new JourneyError('UNAVAILABLE');
    return journeyJson({ opened: true }, 200, a.account);
  });
}
