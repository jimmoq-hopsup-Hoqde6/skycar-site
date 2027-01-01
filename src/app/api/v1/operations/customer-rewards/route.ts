import { customerRewardApi } from '@/server/goals/pack-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = customerRewardApi.list;
export const POST = customerRewardApi.sent;
