import { technicianPhotoApi } from '@/server/technician/photo-routes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = technicianPhotoApi.list;
export const POST = technicianPhotoApi.decide;
