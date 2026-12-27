import { readTime, runTimeCommand } from '@/server/care/agree-time';
import { identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { ApiFault } from '@/server/http/api-boundary.mjs';
import { technicianJobAccess } from '@/server/technician/repository';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

// The chosen technician's side of agreeing on the day and time (D-034).
async function access({ params }: Context) {
  const id = identifier((await params).id);
  let found;
  try { found = await technicianJobAccess(id); } catch (error) { throw error instanceof ApiFault ? new JourneyError(error.code) : error; }
  if (!found.selected) throw new JourneyError('NOT_FOUND');
  return { db: found.db, id, role: 'technician' as const, actor: found.account, service: found.service };
}
export async function GET(_request: Request, context: Context) {
  return journeyBoundary(async () => { const person = await access(context); return journeyJson(await readTime(person), 200, person.actor); });
}
export async function POST(request: Request, context: Context) {
  return journeyBoundary(async () => { const person = await access(context); return journeyJson(await runTimeCommand(request, person), 200, person.actor); });
}
