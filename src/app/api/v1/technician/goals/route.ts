import { goalsApi } from '@/server/goals/goals-repository';
import { packApi } from '@/server/goals/pack-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = goalsApi.technician;
export const POST = packApi.ask;
