import { kickJobDispatch } from '@/server/care/job-dispatch-run';
import { journeyAccess } from '@/server/care/journey/repository';
import { commandBody, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
export const runtime = 'nodejs';

/** The customer no longer wants to wait for their saved technician alone. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return journeyBoundary(async () => {
    const a = await journeyAccess(request, (await params).id);
    const body = await commandBody(request);
    if (a.privilegedReviewer || body.account !== a.account) throw new JourneyError('NOT_FOUND');
    const { error } = await a.db.rpc('care_ask_everyone', { p_journey: a.id, p_actor: a.actor, p_guest_key: a.guestKey });
    if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
    kickJobDispatch(a.id);
    return journeyJson({ asked: true }, 200, a.account);
  });
}
