import { saveSplit, splitRequest } from '@/server/care/insurer-invoice';
import { commandBody, identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { ApiFault } from '@/server/http/api-boundary.mjs';
import { technicianJobAccess } from '@/server/technician/repository';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

// Splitting the price for the customer's insurer: only the technician who did the job.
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
    return journeyJson(await splitRequest(db, id), 200, account);
  });
}
export async function POST(request: Request, context: Context) {
  return journeyBoundary(async () => {
    const { db, id, account } = await access(context);
    return journeyJson(await saveSplit(db, id, account, await commandBody(request)), 200, account);
  });
}
