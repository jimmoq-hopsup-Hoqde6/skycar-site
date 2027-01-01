import { rulesApi } from '@/server/technician/rules-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = rulesApi.read;
export const POST = rulesApi.agree;
