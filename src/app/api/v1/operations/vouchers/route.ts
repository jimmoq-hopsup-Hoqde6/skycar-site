import { voucherApi } from '@/server/vouchers/vouchers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = voucherApi.list;
export const POST = voucherApi.refund;
