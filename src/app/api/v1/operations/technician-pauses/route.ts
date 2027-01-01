import { technicianPauses } from '@/server/operations/technician-pauses-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = technicianPauses.list;
export const POST = technicianPauses.set;
