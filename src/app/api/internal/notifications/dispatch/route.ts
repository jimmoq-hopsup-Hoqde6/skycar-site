// Technicians' connected Google Calendars, then a retry sweep for jobs still waiting for technicians, then cleaning times nobody paid for, customers who have waited too long, jobs whose customer didn't answer on the day, refunds for jobs both sides cancelled and for 24-hour jobs that started too late, old plate lookups and technician locations, what is left of deleted technician accounts, rain alerts, reminders of regular cleans, and invoices and journey, voucher, reward and Google review emails. Sample car pictures are collected after the answer is sent.
// Call on a schedule with `Authorization: Bearer $CRON_SECRET`.
import { timingSafeEqual } from 'node:crypto';
import { after } from 'next/server';
import { dispatchJobs } from '@/server/care/job-dispatch.mjs';
import { cleaningPricesOn, releaseUnpaidCleaning } from '@/server/care/cleaning';
import { refundAgreedJobs } from '@/server/care/cancel-together';
import { refundRush } from '@/server/care/needed';
import { finishUnansweredJobs } from '@/server/care/finish-job';
import { collectSamplePictures } from '@/server/garage/handler';
import { checkGoogleCalendars } from '@/server/google/calendar';
import { emailNotificationsEnabled, runCleaningReminders, runInvoices, runMessageEmails, runRewardEmails, runWaitFollowUps, runGoogleReviewEmails, runJourneyNotifications } from '@/server/notifications/run';
import { runVoucherEmails } from '@/server/vouchers/vouchers';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { finishClosedAccounts } from '@/server/technician/closed-accounts.mjs';
import { forgetOldLocations } from '@/server/technician/travel-repository';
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
    after(collectSamplePictures);
    const calendars = await checkGoogleCalendars();
    const jobs = await dispatchJobs({ db, limit: 25, listPrices: cleaningPricesOn(), rush: true });
    const released = await releaseUnpaidCleaning(db);
    const waits = await runWaitFollowUps();
    const finished = await finishUnansweredJobs(db);
    const refunds = await refundAgreedJobs(db);
    const rush = await refundRush(db);
    await forgetOldLookups(db);
    await forgetOldLocations(db);
    await finishClosedAccounts(db);
    const rain = await runRainAlerts();
    // A problem with invoices must not stop the other emails.
    const invoices = await runInvoices(25).catch(() => { console.error(JSON.stringify({ event: 'invoice_run_failed' })); return { failed: true }; });
    const messages = await runMessageEmails(25).catch(() => { console.error(JSON.stringify({ event: 'message_email_run_failed' })); return { failed: true }; });
    const reviews = await runGoogleReviewEmails().catch(() => { console.error(JSON.stringify({ event: 'google_review_run_failed' })); return { failed: true }; });
    const rewards = await runRewardEmails(25).catch(() => { console.error(JSON.stringify({ event: 'reward_email_run_failed' })); return { failed: true }; });
    const cleans = await runCleaningReminders();
    if (!emailNotificationsEnabled()) return Response.json({ data: { disabled: true, jobs, released, waits, finished, refunds, rush, rain, calendars, invoices } }, { headers });
    return Response.json({ data: { ...await runJourneyNotifications(25), vouchers: await runVoucherEmails(25), jobs, released, waits, finished, refunds, rush, rain, calendars, invoices, messages, cleans, rewards, reviews } }, { headers });
  } catch {
    return Response.json({ error: { code: 'UNAVAILABLE' } }, { status: 503, headers });
  }
}
