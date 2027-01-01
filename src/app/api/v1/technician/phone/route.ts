import { phoneApi } from '@/server/technician/phone-repository';

export const dynamic = 'force-dynamic';
export const GET = phoneApi.read;
export const POST = phoneApi.write;
