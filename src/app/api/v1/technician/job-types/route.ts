import { createJobTypesHandlers } from '@/server/technician/job-types-http.mjs';
import { readTechnicianJobTypes, saveTechnicianJobTypes } from '@/server/technician/job-types-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handlers = createJobTypesHandlers({ read: readTechnicianJobTypes, save: saveTechnicianJobTypes });
export const GET = handlers.read;
export const PUT = handlers.save;
