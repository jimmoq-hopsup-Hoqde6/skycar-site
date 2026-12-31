import { readTime, runTimeCommand } from '@/server/care/agree-time';
import { journeyAccess } from '@/server/care/journey/repository';
import { journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

// The customer's side of agreeing on the day and time (D-034). Skycar staff don't take part.
async function access(request: Request, { params }: Context) {
  const found = await journeyAccess(request, (await params).id);
  // A technician's login on the customer's phone doesn't matter: whoever sent the request is its customer.
  if (found.admin) throw new JourneyError('FORBIDDEN');
  return { db: found.db, id: found.id, account: found.account, role: 'customer' as const, actor: found.actor, guestKey: found.guestKey, service: found.source.service };
}
export async function GET(request: Request, context: Context) {
  return journeyBoundary(async () => { const person = await access(request, context); return journeyJson(await readTime(person), 200, person.account); });
}
export async function POST(request: Request, context: Context) {
  return journeyBoundary(async () => { const person = await access(request, context); return journeyJson(await runTimeCommand(request, person), 200, person.account); });
}
