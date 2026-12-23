import { applicationApi } from '@/server/technician/application-routes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = applicationApi.list;
export const POST = applicationApi.decide;
