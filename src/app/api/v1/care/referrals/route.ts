import { referralApi } from '@/server/referrals/repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = referralApi.read;
export const POST = referralApi.create;
