import { createPayHandler } from '@/server/technician/pay-http.mjs';
import { readTechnicianPay } from '@/server/technician/pay-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = createPayHandler(readTechnicianPay);
