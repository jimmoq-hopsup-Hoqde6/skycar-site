import { journeyAccess } from '@/server/care/journey/repository';
import { journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { readTrip } from '@/server/care/trips';
export const runtime = 'nodejs';

// Is the technician on the way? Read-only, for the customer and Skycar staff.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return journeyBoundary(async () => {
    const found = await journeyAccess(request, (await params).id);
    if (found.privilegedReviewer && !found.admin) throw new JourneyError('NOT_FOUND');
    return journeyJson(await readTrip(found), 200, found.account);
  });
}
