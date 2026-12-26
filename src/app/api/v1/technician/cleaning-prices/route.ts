import { createCleaningPricesHandlers } from '@/server/technician/cleaning-prices-http.mjs';
import { readTechnicianCleaningPrices, saveTechnicianCleaningPrices } from '@/server/technician/cleaning-prices-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handlers = createCleaningPricesHandlers({ read: readTechnicianCleaningPrices, save: saveTechnicianCleaningPrices });
export const GET = handlers.read;
export const PUT = handlers.save;
