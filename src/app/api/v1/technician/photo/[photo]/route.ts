import { technicianPhotoApi } from '@/server/technician/photo-routes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = async (request: Request, { params }: { params: Promise<{ photo: string }> }) => technicianPhotoApi.view(request, (await params).photo);
