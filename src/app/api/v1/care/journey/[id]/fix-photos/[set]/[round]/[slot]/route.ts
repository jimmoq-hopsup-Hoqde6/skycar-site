import { journeyAccess } from '@/server/care/journey/repository';
import { journeyBoundary } from '@/server/care/journey/http';
import { fixPhoto, fixSet } from '@/server/care/fix-photos';
export const runtime = 'nodejs';
// The technician's photos of a return visit, for the customer once the visit is over and for Skycar staff.
export async function GET(request: Request, { params }: { params: Promise<{ id: string; set: string; round: string; slot: string }> }) {
  return journeyBoundary(async () => {
    const { id, set, round, slot } = await params, access = await journeyAccess(request, id);
    const photo = await fixPhoto(access.db, access.id, fixSet(set), round, slot, !access.admin);
    return new Response(new Uint8Array(photo.bytes), { headers: { 'Content-Type': photo.mime, 'Cache-Control': 'private, no-store', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff', 'X-Skycar-Account': access.account } });
  });
}
