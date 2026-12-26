import { journeyAccess } from '@/server/care/journey/repository';
import { identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { readMessages, runMessageCommand } from '@/server/care/messages';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

// The customer's side of the chat. ?expert= names one of the technicians who sent a quote, before the customer chooses. Skycar staff can read it. Technicians use /technician/jobs/[id]/messages.
async function access(request: Request, { params }: Context) {
  const found = await journeyAccess(request, (await params).id);
  if (found.privilegedReviewer && !found.admin) throw new JourneyError('NOT_FOUND');
  // A signed-in person who opens their own guest request is still its guest.
  const role = found.admin ? 'staff' as const : 'customer' as const;
  const expert = new URL(request.url).searchParams.get('expert');
  return { db: found.db, id: found.id, account: found.account, role, actor: found.actor, guestKey: found.guestKey, expert: expert === null ? null : identifier(expert) };
}
export async function GET(request: Request, context: Context) {
  return journeyBoundary(async () => {
    const person = await access(request, context);
    return journeyJson(await readMessages(person), 200, person.account);
  });
}
export async function POST(request: Request, context: Context) {
  return journeyBoundary(async () => {
    const person = await access(request, context);
    return journeyJson(await runMessageCommand(request, person), 200, person.account);
  });
}
