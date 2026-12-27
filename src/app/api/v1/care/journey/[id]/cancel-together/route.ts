import { runCancelTogether } from '@/server/care/cancel-together';
import { journeyAccess } from '@/server/care/journey/repository';
import { journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

// The customer's side of cancelling together (D-028). Staff cancel and refund from the operations page.
export async function POST(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const found = await journeyAccess(request, (await params).id);
    if (found.admin || found.privilegedReviewer) throw new JourneyError('FORBIDDEN');
    return journeyJson(await runCancelTogether(request, found.db, found.id, null), 200, found.account);
  });
}
