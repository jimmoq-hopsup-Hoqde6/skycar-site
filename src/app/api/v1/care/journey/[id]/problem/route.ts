import { journeyAccess } from '@/server/care/journey/repository';
import { journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { readWorkProblem, runProblemCommand } from '@/server/care/work-problems';
import { kickJourneyNotifications } from '@/server/notifications/run';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

// The customer's side and staff's side of a reported problem. Technicians use /technician/jobs/[id]/problem.
async function access(request: Request, { params }: Context) {
  const found = await journeyAccess(request, (await params).id);
  if (found.privilegedReviewer && !found.admin) throw new JourneyError('NOT_FOUND');
  return { ...found, role: found.admin ? 'staff' as const : 'customer' as const };
}
export async function GET(request: Request, context: Context) {
  return journeyBoundary(async () => {
    const found = await access(request, context);
    return journeyJson(await readWorkProblem(found), 200, found.account);
  });
}
export async function POST(request: Request, context: Context) {
  return journeyBoundary(async () => {
    const found = await access(request, context);
    const { status } = await runProblemCommand(request, found);
    kickJourneyNotifications();
    return journeyJson({ status }, 200, found.account);
  });
}
