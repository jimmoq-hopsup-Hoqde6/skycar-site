import { bookedTechnicianPhoto, journeyAccess } from '@/server/care/journey/repository';
import { journeyBoundary } from '@/server/care/journey/http';
import { photoResponse } from '@/server/technician/photo-files.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => journeyBoundary(async () =>
  photoResponse(await bookedTechnicianPhoto(await journeyAccess(request, (await params).id))));
