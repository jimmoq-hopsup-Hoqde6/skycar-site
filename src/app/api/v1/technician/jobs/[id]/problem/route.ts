import { technicianJobAccess } from '@/server/technician/repository';
import { ApiFault } from '@/server/http/api-boundary.mjs';
import { identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { readWorkProblem, runProblemCommand } from '@/server/care/work-problems';
import { kickJourneyNotifications } from '@/server/notifications/run';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

// The technician's side of a reported problem: only the technician who did the job.
async function access({ params }: Context) {
  const id = identifier((await params).id);
  try {
    const { db, account, selected } = await technicianJobAccess(id);
    if (!selected) throw new JourneyError('NOT_FOUND');
    return { db, id, actor: account, guestKey: null, role: 'technician' as const };
  } catch (error) {
    throw error instanceof ApiFault ? new JourneyError(error.code) : error;
  }
}
export async function GET(_request: Request, context: Context) {
  return journeyBoundary(async () => {
    const who = await access(context);
    return journeyJson(await readWorkProblem(who), 200, who.actor);
  });
}
export async function POST(request: Request, context: Context) {
  return journeyBoundary(async () => {
    const who = await access(context);
    const { status } = await runProblemCommand(request, who);
    kickJourneyNotifications();
    return journeyJson({ status }, 200, who.actor);
  });
}
