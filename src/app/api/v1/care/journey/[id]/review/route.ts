import { journeyAccess } from '@/server/care/journey/repository';
import { commandBody, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const a = await journeyAccess(request, (await params).id);
    if (a.privilegedReviewer) throw new JourneyError('NOT_FOUND');
    const { data, error } = await a.db.rpc('care_rating_state', { p_journey: a.id });
    if (error) throw new JourneyError('UNAVAILABLE');
    if (!data) throw new JourneyError('NOT_FOUND');
    return journeyJson(data, 200, a.account);
  });
}
export async function POST(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const a = await journeyAccess(request, (await params).id);
    const body = await commandBody(request);
    if (a.privilegedReviewer || body.account !== a.account) throw new JourneyError('NOT_FOUND');
    if (Object.keys(body).some(key => !['stars', 'comment', 'account'].includes(key)) ||
        typeof body.stars !== 'number' || !Number.isInteger(body.stars) || body.stars < 1 || body.stars > 5 ||
        typeof body.comment !== 'string' || body.comment.length > 500 || body.comment.includes('\0'))
      throw new JourneyError('INVALID_RATING');
    const { error } = await a.db.rpc('care_write_technician_review', {
      p_journey: a.id,
      p_actor: a.actor,
      p_guest_key: a.guestKey,
      p_stars: body.stars,
      p_comment: body.comment.trim(),
    });
    if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
    return journeyJson({ submitted: true }, 200, a.account);
  });
}
