import { reserveApi } from '@/server/technician/reserve-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = reserveApi.list;
export const POST = reserveApi.move;
