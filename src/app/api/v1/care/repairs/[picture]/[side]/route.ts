import { journeyBoundary } from '@/server/care/journey/http';
import { publicRepairPhoto } from '@/server/care/repair-photos';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Public: a past repair with its number plate covered. Kept by the browser for five minutes only, so taking it back works soon. */
export const GET = (_request: Request, { params }: { params: Promise<{ picture: string; side: string }> }) => journeyBoundary(async () => {
  const { picture, side } = await params;
  return new Response(await publicRepairPhoto(picture, side), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' } });
});
