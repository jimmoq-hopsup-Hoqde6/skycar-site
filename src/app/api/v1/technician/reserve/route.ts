import { reserveApi } from '@/server/technician/reserve-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = reserveApi.read;
export const POST = reserveApi.agree;
