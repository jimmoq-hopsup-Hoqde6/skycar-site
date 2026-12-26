// Runtime wiring for journey emails (#52). Off unless NOTIFICATIONS_EMAIL=on and the provider key is
// set, so merging this changes nothing until the owner switches it on in the hosting settings.
import { after } from 'next/server';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { featureEnabled } from '@/server/env';
import { autoFinishOn } from '@/domain/care/finish-job.mjs';
import { createResendSender } from './email-sender.mjs';
import { dispatchJourneyNotifications, supabaseNotificationStore } from './dispatcher.mjs';
import { invoicesOn, issueInvoices, sendInvoiceEmails } from '@/server/care/invoices';
import { sendStaffAlert } from './staff-alerts.mjs';
import { sendMessageEmails } from './message-emails.mjs';
import { renderJourneyEmail } from './templates.mjs';

export function emailNotificationsEnabled() {
  return process.env.NOTIFICATIONS_EMAIL === 'on' && Boolean(process.env.RESEND_API_KEY) && Boolean(process.env.SKYCAR_PUBLIC_URL);
}

export function emailSender() {
  return createResendSender({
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

// Tell the other side about chat messages they haven't read (docs/MESSAGES.md).
export async function runMessageEmails(limit = 10, journeyId: string | null = null) {
  if (!emailNotificationsEnabled() || !featureEnabled('CHAT')) return { disabled: true };
  return sendMessageEmails({ db: createSupabaseTrustedServerClient(), send: emailSender(), baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '', limit, journeyId });
}
export function kickMessageEmails(journeyId: string) {
  if (!emailNotificationsEnabled()) return;
  after(async () => { try { await runMessageEmails(2, journeyId); } catch { console.warn(JSON.stringify({ event: 'message_email_dispatch_failed' })); } });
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

// Tell the customer that their technician is waiting for an answer about extra work. One try: the technician is with
// them, and the request is already on their booking page.
export function emailExtraWork(db: ReturnType<typeof createSupabaseTrustedServerClient>, journeyId: string, extraWorkId: string) {
  if (!emailNotificationsEnabled()) return;
  after(async () => {
    let outcome = 'failed';
    try {
      const guest = await db.from('care_guest_requests').select('payload').eq('id', journeyId).maybeSingle();
      let to = guest.data?.payload?.email;
      if (!guest.data) {
        const request = await db.from('care_requests').select('customer_id').eq('id', journeyId).single();
        to = (await db.auth.admin.getUserById(request.data?.customer_id)).data.user?.email;
      }
      const message = renderJourneyEmail({ kind: 'extra_work', journeyId, service: '', startsAt: null, endsAt: null }, { baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '' });
      ({ outcome } = await emailSender()({ to, ...message, idempotencyKey: `skycar-extra-work-${extraWorkId}` }));
    } catch { /* logged below */ }
    if (outcome !== 'sent') console.warn(JSON.stringify({ event: 'extra_work_email_not_sent', journey_id: journeyId, outcome }));
  });
}
