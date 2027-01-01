import { createTechnicianHandlers } from '@/server/technician/http.mjs';
import { uploadTechnicianFix } from '@/server/technician/repository';
export const runtime = 'nodejs';
export async function POST(request: Request, { params }: { params: Promise<{ id: string; set: string }> }) {
  const { id, set } = await params;
  return createTechnicianHandlers({ upload: uploadTechnicianFix(set) }).upload(request, id, 'fix');
}
