import { technicianPhotoApi } from '@/server/technician/photo-routes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = technicianPhotoApi.state;
export const POST = technicianPhotoApi.save;
