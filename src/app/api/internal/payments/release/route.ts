// Release sweep (#54): pays technicians for jobs the customer has confirmed, if the immediate release
// was missed. Call on a schedule with `Authorization: Bearer $CRON_SECRET`.
import { timingSafeEqual } from 'node:crypto';
import { releaseHeldPayments } from '@/server/payments/release';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function authorised(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return false;
  const given = Buffer.from(request.headers.get('authorization') ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'no-store' };
  if (!authorised(request)) return Response.json({ error: { code: 'UNAUTHENTICATED' } }, { status: 401, headers });
  try { return Response.json({ data: await releaseHeldPayments(25) }, { headers }); }
  catch { return Response.json({ error: { code: 'UNAVAILABLE' } }, { status: 503, headers }); }
}
