// Runtime wiring for journey emails (#52). Off unless NOTIFICATIONS_EMAIL=on and the provider key is
// set, so merging this changes nothing until the owner switches it on in the hosting settings.
import { after } from 'next/server';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { featureEnabled, requireSupabaseSecretConfig } from '@/server/env';
import { autoFinishOn } from '@/domain/care/finish-job.mjs';
import { createResendSender } from './email-sender.mjs';
import { dispatchJourneyNotifications, supabaseNotificationStore } from './dispatcher.mjs';
import { packOn } from '@/domain/goals/pack.mjs';
import { sendRewardEmails } from '@/server/goals/reward-emails.mjs';
import { invoicesOn, issueInvoices, sendInvoiceEmails } from '@/server/care/invoices';
import { remindCleans } from '@/server/care/cleaning-reminders.mjs';
import { followUpWaits } from '@/server/care/waits.mjs';
import { sendStaffAlert } from './staff-alerts.mjs';
import { sendMessageEmails } from './message-emails.mjs';
import { renderJourneyEmail } from './templates.mjs';
import { googleReviewUrl } from '@/domain/care/google-review.mjs';
import { sendGoogleReviewEmails } from '@/server/care/google-reviews.mjs';

export function emailNotificationsEnabled() {
  return process.env.NOTIFICATIONS_EMAIL === 'on' && Boolean(process.env.RESEND_API_KEY) && Boolean(process.env.SKYCAR_PUBLIC_URL);
}

/** `timeoutMs`: longer for an email with photos in it. */
export function emailSender(timeoutMs?: number) {
  return createResendSender({
    timeoutMs,
    apiKey: process.env.RESEND_API_KEY ?? '',
    from: process.env.NOTIFICATIONS_FROM || 'Skycar <info@skycar.au>',
    replyTo: process.env.NOTIFICATIONS_REPLY_TO || 'info@skycar.au',
  });
}

export async function runJourneyNotifications(limit = 10) {
  if (!emailNotificationsEnabled()) return { disabled: true };
  const send = emailSender();
  const store = supabaseNotificationStore(createSupabaseTrustedServerClient());
  return dispatchJourneyNotifications({
    ...store, send, limit, autoFinish: autoFinishOn(process.env), baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '',
    log: (event: string, fields?: Record<string, unknown>) => console.warn(JSON.stringify({ event, ...fields })),
  });
}

// Remind technicians who haven't answered, and tell staff and the customer when a wait is over its time (D-030).
export async function runWaitFollowUps() {
  if (!emailNotificationsEnabled()) return { disabled: true };
  try {
    return await followUpWaits({ db: createSupabaseTrustedServerClient(), send: emailSender(), baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '', staffEmail: process.env.NOTIFICATIONS_STAFF_EMAIL?.trim() });
  } catch { console.error(JSON.stringify({ event: 'wait_follow_up_failed' })); return { failed: true }; }
}

// Tell customers with a regular cleaning plan that the next visit is a week away (D-042).
export async function runCleaningReminders() {
  if (!emailNotificationsEnabled() || !featureEnabled('CLEANING_PLANS')) return { disabled: true };
  try { return await remindCleans({ db: createSupabaseTrustedServerClient(), send: emailSender(), baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '' }); }
  catch { console.error(JSON.stringify({ event: 'cleaning_reminders_failed' })); return { failed: true }; }
}

// Issue any invoice that is due (a finished job or a refund), then email it. Without email set up, customers still open
// it from their booking and Garage.
export async function runInvoices(limit = 10) {
  if (!invoicesOn()) return { disabled: true };
  const db = createSupabaseTrustedServerClient();
  const issued = await issueInvoices(db, limit);
  const emails = emailNotificationsEnabled()
    ? await sendInvoiceEmails(db, { send: emailSender(), baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '', limit }) : null;
  return { issued, emails };
}

// Call after a successful journey change. Runs once the response has been sent; a failure here never
// affects the customer's action, and the retry route picks up anything left behind.
export function kickJourneyNotifications() {
  if (!emailNotificationsEnabled() && !invoicesOn()) return;
  after(async () => {
    try { await runJourneyNotifications(10); } catch { console.warn(JSON.stringify({ event: 'notification_dispatch_failed' })); }
    try { await runInvoices(); } catch { console.error(JSON.stringify({ event: 'invoice_run_failed' })); }
  });
}

// Tell technicians who have unlocked their reward (docs/GOALS.md).
export async function runRewardEmails(limit = 10) {
  if (!emailNotificationsEnabled() || !packOn(process.env)) return { disabled: true };
  return sendRewardEmails({ db: createSupabaseTrustedServerClient(), send: emailSender(), baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '', limit });
}

// Tell the other side about chat messages they haven't read (docs/MESSAGES.md).
export async function runMessageEmails(limit = 10, journeyId: string | null = null) {
  if (!emailNotificationsEnabled() || !featureEnabled('CHAT')) return { disabled: true };
  return sendMessageEmails({ db: createSupabaseTrustedServerClient(), send: emailSender(), baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '', limit, journeyId });
}
export function kickMessageEmails(journeyId: string) {
  if (!emailNotificationsEnabled()) return;
  after(async () => { try { await runMessageEmails(2, journeyId); } catch { console.warn(JSON.stringify({ event: 'message_email_dispatch_failed' })); } });
}

// Ask for a Google review once, a day after the job ended (docs/GOOGLE_REVIEWS.md).
export async function runGoogleReviewEmails(limit = 25) {
  const reviewUrl = googleReviewUrl(process.env);
  if (!emailNotificationsEnabled() || !reviewUrl) return { disabled: true };
  return sendGoogleReviewEmails({ db: createSupabaseTrustedServerClient(), send: emailSender(), reviewUrl, baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '', secret: requireSupabaseSecretConfig().secretKey, limit });
}

// Tell staff about a customer action once the response has been sent. `key` is the customer's own
// idempotency key. A failure is logged and never affects the customer; the item is still in the queue.
export function alertStaff(kind: string, requestId: string, key: string) {
  const to = process.env.NOTIFICATIONS_STAFF_EMAIL?.trim();
  if (!to || !emailNotificationsEnabled()) return;
  after(async () => {
    let outcome = 'failed';
    try { ({ outcome } = await sendStaffAlert({ kind, requestId, key, to, baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '', send: emailSender() })); } catch { /* logged below */ }
    if (outcome !== 'sent') console.error(JSON.stringify({ event: 'staff_alert_not_sent', kind, request_id: requestId, outcome }));
  });
}

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;

// Sent once, straight away, because the other person may be waiting. The same thing is already on their page.
function emailNow(kind: string, journeyId: string, key: string, address: () => Promise<string | null | undefined>) {
  if (!emailNotificationsEnabled()) return;
  after(async () => {
    let outcome = 'failed';
    try {
      const message = renderJourneyEmail({ kind, journeyId, service: '', startsAt: null, endsAt: null }, { baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '' });
      ({ outcome } = await emailSender()({ to: await address(), ...message, idempotencyKey: key }));
    } catch { /* logged below */ }
    if (outcome !== 'sent') console.warn(JSON.stringify({ event: `${kind}_email_not_sent`, journey_id: journeyId, outcome }));
  });
}

export async function customerEmail(db: Db, journeyId: string): Promise<string | null | undefined> {
  const guest = await db.from('care_guest_requests').select('payload').eq('id', journeyId).maybeSingle();
  if (guest.data) return guest.data.payload?.email;
  const request = await db.from('care_requests').select('customer_id').eq('id', journeyId).single();
  return (await db.auth.admin.getUserById(request.data?.customer_id)).data.user?.email;
}

export function emailCustomerNow(db: Db, kind: string, journeyId: string, itemId: string) {
  emailNow(kind, journeyId, `skycar-${kind.replaceAll('_', '-')}-${itemId}`, () => customerEmail(db, journeyId));
}

/** The technician doing the job. */
export function emailTechnicianNow(db: Db, kind: string, journeyId: string, itemId: string) {
  emailNow(kind, journeyId, `skycar-${kind.replaceAll('_', '-')}-${itemId}`, async () => {
    const journey = await db.from('care_journeys').select('expert_id').eq('id', journeyId).single();
    const account = await db.from('care_technician_accounts').select('user_id').eq('expert_id', journey.data?.expert_id).eq('active', true).single();
    return (await db.auth.admin.getUserById(account.data?.user_id)).data.user?.email;
  });
}
