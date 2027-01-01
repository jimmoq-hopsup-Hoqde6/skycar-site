import { boundedBody, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { journeyAccess } from '@/server/care/journey/repository';

export const runtime = 'nodejs';

// The customer no longer needs the job within 24 hours, so the extra comes off every price (D-047). Safe to repeat.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return journeyBoundary(async () => {
    const access = await journeyAccess(request, (await params).id);
    await boundedBody(request);
    if (access.admin) throw new JourneyError('FORBIDDEN');
    const { data, error } = await access.db.rpc('care_rush_stop', { p_id: access.id, p_actor: access.actor, p_guest_key: access.guestKey });
    if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
    return journeyJson({ stopped: data === true }, 200, access.account);
  });
}
