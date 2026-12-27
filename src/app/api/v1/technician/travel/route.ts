import { createTravelHandlers } from '@/server/technician/travel-http.mjs';
import { readTechnicianTravel, saveTechnicianTravel } from '@/server/technician/travel-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handlers = createTravelHandlers({ read: readTechnicianTravel, save: saveTechnicianTravel });
export const GET = handlers.read;
export const PUT = handlers.save;
