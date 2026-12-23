import { membershipApi } from '@/server/technician/membership-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = membershipApi.list;
export const POST = membershipApi.decide;
