import { technicianReports } from '@/server/operations/technician-reports-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = technicianReports.list;
export const POST = technicianReports.close;
