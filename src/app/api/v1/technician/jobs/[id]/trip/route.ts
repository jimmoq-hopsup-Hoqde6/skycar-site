import { technicianJobAccess } from '@/server/technician/repository';
import { ApiFault } from '@/server/http/api-boundary.mjs';
import { identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { readTechnicianTrip, runTripCommand } from '@/server/care/trips';
import { kickJourneyNotifications } from '@/server/notifications/run';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

// The drive to a booking: only the technician on the job.
async function access({ params }: Context) {
  const id = identifier((await params).id);
  try {
    const { db, account, selected } = await technicianJobAccess(id);
    if (!selected) throw new JourneyError('NOT_FOUND');
    return { db, id, actor: account };
  } catch (error) {
    throw error instanceof ApiFault ? new JourneyError(error.code) : error;
  }
}
export async function GET(_request: Request, context: Context) {
  return journeyBoundary(async () => {
    const who = await access(context);
    return journeyJson(await readTechnicianTrip(who), 200, who.actor);
  });
}
export async function POST(request: Request, context: Context) {
  return journeyBoundary(async () => {
    const who = await access(context);
    const { action, status } = await runTripCommand(request, who);
    // Carrying on can send an email that was held back while another job was the next one.
    if (action === 'set_off' || action === 'resume') kickJourneyNotifications();
    return journeyJson({ status }, 200, who.actor);
  });
}
