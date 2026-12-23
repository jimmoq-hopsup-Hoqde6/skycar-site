// Retry sweep for jobs still waiting for technicians, then for invoices and journey emails (#52). Call on a schedule with `Authorization: Bearer $CRON_SECRET`.
import { timingSafeEqual } from 'node:crypto';
import { dispatchJobs } from '@/server/care/job-dispatch.mjs';
import { emailNotificationsEnabled, runInvoices, runJourneyNotifications } from '@/server/notifications/run';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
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
  try {
    const jobs = await dispatchJobs({ db: createSupabaseTrustedServerClient(), limit: 25 });
    // A problem with invoices must not stop the other emails.
    const invoices = await runInvoices(25).catch(() => { console.error(JSON.stringify({ event: 'invoice_run_failed' })); return { failed: true }; });
    if (!emailNotificationsEnabled()) return Response.json({ data: { disabled: true, jobs, invoices } }, { headers });
    return Response.json({ data: { ...await runJourneyNotifications(25), jobs, invoices } }, { headers });
  } catch {
    return Response.json({ error: { code: 'UNAVAILABLE' } }, { status: 503, headers });
  }
}
