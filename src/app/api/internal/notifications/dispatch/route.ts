// Technicians' connected Google Calendars, then a retry sweep for jobs still waiting for technicians, then old plate lookups, rain alerts, and journey and voucher emails.
// Call on a schedule with `Authorization: Bearer $CRON_SECRET`.
import { timingSafeEqual } from 'node:crypto';
import { dispatchJobs } from '@/server/care/job-dispatch.mjs';
import { checkGoogleCalendars } from '@/server/google/calendar';
import { emailNotificationsEnabled, runJourneyNotifications } from '@/server/notifications/run';
import { runVoucherEmails } from '@/server/vouchers/vouchers';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { forgetOldLookups } from '@/server/vehicle/lookup-results';
import { runRainAlerts } from '@/server/weather/run';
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
    const db = createSupabaseTrustedServerClient();
    const calendars = await checkGoogleCalendars();
    const jobs = await dispatchJobs({ db, limit: 25 });
    await forgetOldLookups(db);
    const rain = await runRainAlerts();
    if (!emailNotificationsEnabled()) return Response.json({ data: { disabled: true, jobs, rain, calendars } }, { headers });
    return Response.json({ data: { ...await runJourneyNotifications(25), vouchers: await runVoucherEmails(25), jobs, rain, calendars } }, { headers });
  } catch {
    return Response.json({ error: { code: 'UNAVAILABLE' } }, { status: 503, headers });
  }
}
