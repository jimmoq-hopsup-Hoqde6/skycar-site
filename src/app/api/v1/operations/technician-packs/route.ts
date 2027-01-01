import { packApi } from '@/server/goals/pack-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = packApi.list;
export const POST = packApi.sent;
