import { voucherApi } from '@/server/vouchers/vouchers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = voucherApi.confirm;
export const POST = voucherApi.start;
