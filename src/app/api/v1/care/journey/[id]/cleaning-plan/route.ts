import { changePlan, openNextVisit, planCookie } from '@/server/care/cleaning-plans';
import { commandBody, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { journeyAccess } from '@/server/care/journey/repository';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

/** { action: 'start', every_weeks } | { action: 'skip' } | { action: 'stop' } | { action: 'next' }. Each can be repeated safely except skip. */
export async function POST(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const access = await journeyAccess(request, (await params).id);
    const { action, every_weeks: weeks, ...rest } = await commandBody(request);
    if (Object.keys(rest).length || (weeks !== undefined && action !== 'start')) throw new JourneyError('VALIDATION_FAILED');
    if (action === 'next') {
      const { id, cookie } = await openNextVisit(access, request);
      const response = journeyJson({ id }, 200, access.account);
      if (cookie) response.headers.append('Set-Cookie', cookie);
      return response;
    }
    const response = journeyJson({ plan: await changePlan(access, action, weeks) }, 200, access.account), kept = planCookie(access);
    if (kept) response.headers.append('Set-Cookie', kept);
    return response;
  });
}
