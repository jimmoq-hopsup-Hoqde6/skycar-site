import { boundedBody, commandBody, identifier, journeyBoundary, JourneyError, journeyJson } from '@/server/care/journey/http';
import { operationsAccess } from '@/server/care/journey/repository';
import { keepRepairPrivate, repairShareQueue, showRepair } from '@/server/care/repair-photos';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = () => journeyBoundary(async () => journeyJson(await repairShareQueue(await operationsAccess())));
/** A form with the two covered copies shows the repair. JSON with only its id keeps it private, or takes it down. */
export const POST = (request: Request) => journeyBoundary(async () => {
  const staff = await operationsAccess(), type = request.headers.get('content-type') ?? '';
  if (!type.startsWith('multipart/form-data')) {
    const body = await commandBody(request);
    if (Object.keys(body).length !== 1) throw new JourneyError('VALIDATION_FAILED');
    await keepRepairPrivate(staff, identifier(body.id));
  } else {
    const bytes = await boundedBody(request, 1_900_000);
    const form = await new Response(bytes, { headers: { 'Content-Type': type } }).formData().catch(() => { throw new JourneyError('REPAIR_PHOTOS_INVALID'); });
    await showRepair(staff, identifier(form.get('id')), form);
  }
  return journeyJson(await repairShareQueue(staff));
});
