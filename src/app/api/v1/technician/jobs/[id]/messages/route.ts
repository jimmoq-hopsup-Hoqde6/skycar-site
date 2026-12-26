import { technicianJobAccess } from '@/server/technician/repository';
import { ApiFault } from '@/server/http/api-boundary.mjs';
import { identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { readMessages, runMessageCommand } from '@/server/care/messages';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

// The technician's side of the chat: only the technician on the job.
async function access({ params }: Context) {
  const id = identifier((await params).id);
  try {
    const { db, account, selected } = await technicianJobAccess(id);
    if (!selected) throw new JourneyError('NOT_FOUND');
    return { db, id, actor: account, role: 'technician' as const };
  } catch (error) {
    throw error instanceof ApiFault ? new JourneyError(error.code) : error;
  }
}
export async function GET(_request: Request, context: Context) {
  return journeyBoundary(async () => {
    const person = await access(context);
    return journeyJson(await readMessages(person), 200, person.actor);
  });
}
export async function POST(request: Request, context: Context) {
  return journeyBoundary(async () => {
    const person = await access(context);
    return journeyJson(await runMessageCommand(request, person), 200, person.actor);
  });
}
