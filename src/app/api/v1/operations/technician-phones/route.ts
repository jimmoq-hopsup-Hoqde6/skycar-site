import { phoneApi } from '@/server/technician/phone-repository';

export const dynamic = 'force-dynamic';
export const GET = phoneApi.queue;
export const POST = phoneApi.decide;
