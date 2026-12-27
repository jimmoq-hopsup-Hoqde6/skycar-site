import { runCancelTogether } from '@/server/care/cancel-together';
import { identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { ApiFault } from '@/server/http/api-boundary.mjs';
import { technicianJobAccess } from '@/server/technician/repository';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

// The technician's side of cancelling together (D-028).
export async function POST(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const id = identifier((await params).id);
    let found;
    try { found = await technicianJobAccess(id); } catch (error) { throw error instanceof ApiFault ? new JourneyError(error.code) : error; }
    if (!found.selected) throw new JourneyError('NOT_FOUND');
    return journeyJson(await runCancelTogether(request, found.db, id, found.account), 200, found.account);
  });
}
