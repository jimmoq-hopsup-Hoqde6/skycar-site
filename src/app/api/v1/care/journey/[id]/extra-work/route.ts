import { journeyAccess } from '@/server/care/journey/repository';
import { appOrigin, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { extraWorkCommand, readExtraWork, runCustomerExtraWork, runStaffExtraWork } from '@/server/care/extra-work';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

// The customer's side and staff's side of extra work. Technicians use /technician/jobs/[id]/extra-work.
async function access(request: Request, { params }: Context) {
  const found = await journeyAccess(request, (await params).id);
  if (found.privilegedReviewer && !found.admin) throw new JourneyError('NOT_FOUND');
  return { ...found, role: found.admin ? 'staff' as const : 'customer' as const };
}
export async function GET(request: Request, context: Context) {
  return journeyBoundary(async () => {
    const found = await access(request, context);
    return journeyJson(await readExtraWork(found.db, found.id, found.role), 200, found.account);
  });
}
export async function POST(request: Request, context: Context) {
  return journeyBoundary(async () => {
    const found = await access(request, context);
    const command = await extraWorkCommand(request, found.role);
    const result = found.role === 'staff'
      ? await runStaffExtraWork(found.db, found.id, found.actor!, command)
      : await runCustomerExtraWork(found.db, found.id, command, () => appOrigin(request));
    return journeyJson(result, 200, found.account);
  });
}
