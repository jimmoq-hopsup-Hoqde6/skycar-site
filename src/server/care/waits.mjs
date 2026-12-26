// Follows up waits that nobody has answered (D-029). Runs from the scheduled call, and only while email is on.
import { renderJourneyEmail } from '../notifications/templates.mjs';
import { sendStaffAlert } from '../notifications/staff-alerts.mjs';

const log = (event, fields = {}) => console.error(JSON.stringify({ event, ...fields }));

/**
 * Reminds technicians who haven't answered, then tells staff about each wait that is over its time. The customer is told
 * that staff are on it only once the staff email has gone out.
 * @param {{ db: any, send: (message: any) => Promise<{ outcome: string }>, baseUrl: string, staffEmail?: string, limit?: number, pause?: (ms: number) => Promise<unknown> }} options
 */
export async function followUpWaits({ db, send, baseUrl, staffEmail = '', limit = 25, pause = undefined }) {
  const summary = { reminded: 0, chased: 0, failed: 0 };
  const reminders = await db.rpc('care_quote_reminders', { p_limit: limit });
  if (reminders.error) { summary.failed++; log('quote_reminders_failed'); }
  for (const row of reminders.data ?? []) {
    let outcome = 'failed';
    try {
      const message = renderJourneyEmail({ kind: 'quote_reminder', journeyId: row.journey_id, service: row.service, startsAt: null, endsAt: null }, { baseUrl });
      ({ outcome } = await send({ to: row.email, ...message, idempotencyKey: `skycar-quote-reminder-${row.journey_id}-${row.expert_id}` }));
    } catch { /* counted below */ }
    if (outcome === 'sent') summary.reminded++; else { summary.failed++; log('quote_reminder_not_sent', { journey_id: row.journey_id }); }
  }
  if (!staffEmail) return summary;
  const overdue = await db.rpc('care_overdue_waits', { p_limit: limit });
  if (overdue.error) { summary.failed++; log('overdue_waits_failed'); }
  for (const row of overdue.data ?? []) {
    let outcome = 'failed';
    try {
      ({ outcome } = await sendStaffAlert({ kind: `${row.kind}_late`, requestId: row.journey_id, key: `${row.journey_id}:${row.started_at}`, to: staffEmail, baseUrl, send, ...(pause ? { wait: pause } : {}) }));
      if (outcome === 'sent') {
        const told = await db.rpc('care_wait_chased', { p_journey: row.journey_id, p_kind: row.kind, p_started_at: row.started_at });
        if (told.error) outcome = 'failed';
      }
    } catch { outcome = 'failed'; }
    // Left open, so the next run tries again. Staff don't get a second copy: the key is the same.
    if (outcome === 'sent') summary.chased++; else { summary.failed++; log('late_wait_not_followed_up', { journey_id: row.journey_id, kind: row.kind }); }
  }
  return summary;
}
