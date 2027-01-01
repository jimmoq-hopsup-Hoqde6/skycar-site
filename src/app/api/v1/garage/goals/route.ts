import { goalsApi } from '@/server/goals/goals-repository';
import { customerRewardApi } from '@/server/goals/pack-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = goalsApi.customer;
export const POST = customerRewardApi.ask;
