import { settingsApi } from '@/server/technician/settings-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = settingsApi.changes;
export const POST = settingsApi.decide;
