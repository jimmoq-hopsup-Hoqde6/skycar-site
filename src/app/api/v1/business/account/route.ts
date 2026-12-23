import { businessApi } from '@/server/business/account-routes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = businessApi.read;
export const POST = businessApi.submit;
