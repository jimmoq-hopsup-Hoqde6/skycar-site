import { createTechnicianHandlers } from '@/server/technician/http.mjs';
import { readTechnicianFixPhoto } from '@/server/technician/repository';
export const runtime = 'nodejs';
export async function GET(request: Request, { params }: { params: Promise<{ id: string; set: string; round: string; slot: string }> }) {
  const { id, set, round, slot } = await params;
  return createTechnicianHandlers({ photo: readTechnicianFixPhoto(set, round) }).photo(request, id, slot, 'fix');
}
