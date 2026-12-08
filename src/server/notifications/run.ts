// Runtime wiring for journey emails (#52). Off unless NOTIFICATIONS_EMAIL=on and the provider key is
// set, so merging this changes nothing until the owner switches it on in the hosting settings.
import { after } from 'next/server';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createResendSender } from './email-sender.mjs';
import { dispatchJourneyNotifications, supabaseNotificationStore } from './dispatcher.mjs';

export function emailNotificationsEnabled() {
  return process.env.NOTIFICATIONS_EMAIL === 'on' && Boolean(process.env.RESEND_API_KEY) && Boolean(process.env.SKYCAR_PUBLIC_URL);
}

export async function runJourneyNotifications(limit = 10) {
  if (!emailNotificationsEnabled()) return { disabled: true };
  const send = createResendSender({
    apiKey: process.env.RESEND_API_KEY ?? '',
    from: process.env.NOTIFICATIONS_FROM || 'Skycar <info@skycar.au>',
    replyTo: process.env.NOTIFICATIONS_REPLY_TO || 'info@skycar.au',
  });
  const store = supabaseNotificationStore(createSupabaseTrustedServerClient());
  return dispatchJourneyNotifications({
    ...store, send, limit, baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '',
    log: (event: string, fields?: Record<string, unknown>) => console.warn(JSON.stringify({ event, ...fields })),
  });
}

// Call after a successful journey change. Runs once the response has been sent; a failure here never
// affects the customer's action, and the retry route picks up anything left behind.
export function kickJourneyNotifications() {
  if (!emailNotificationsEnabled()) return;
  after(async () => {
    try { await runJourneyNotifications(10); } catch { console.warn(JSON.stringify({ event: 'notification_dispatch_failed' })); }
  });
}
