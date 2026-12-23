import { technicianJobAccess } from '@/server/technician/repository';
import { ApiFault } from '@/server/http/api-boundary.mjs';
import { identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { extraWorkCommand, readExtraWork, runTechnicianExtraWork } from '@/server/care/extra-work';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

// Extra work found on site: only the technician doing the job.
async function access({ params }: Context) {
  const id = identifier((await params).id);
  try {
    const { db, account, selected } = await technicianJobAccess(id);
    if (!selected) throw new JourneyError('NOT_FOUND');
    return { db, id, account };
  } catch (error) {
    throw error instanceof ApiFault ? new JourneyError(error.code) : error;
  }
}
export async function GET(_request: Request, context: Context) {
  return journeyBoundary(async () => {
    const { db, id, account } = await access(context);
    return journeyJson(await readExtraWork(db, id, 'technician'), 200, account);
  });
}
export async function POST(request: Request, context: Context) {
  return journeyBoundary(async () => {
    const { db, id, account } = await access(context);
    return journeyJson(await runTechnicianExtraWork(db, id, account, await extraWorkCommand(request, 'technician')), 200, account);
  });
}
