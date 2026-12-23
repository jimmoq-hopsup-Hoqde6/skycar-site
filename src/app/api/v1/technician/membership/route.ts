import { membershipApi } from '@/server/technician/membership-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = membershipApi.read;
export const POST = membershipApi.change;
