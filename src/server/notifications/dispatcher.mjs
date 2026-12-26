// Sends due journey emails (#52). Pure orchestration: the database calls, sender and renderer are
// passed in, so this runs the same in tests, in after() hooks and in the retry route.

import { renderJourneyEmail } from './templates.mjs';

/**
 * @param {{
 *   claim: (limit: number) => Promise<any[]>,
 *   finish: (id: string, outcome: string, messageId: string | null, error: string | null) => Promise<string>,
 *   send: (message: any) => Promise<{ outcome: string, messageId?: string | null, error?: string | null }>,
 *   baseUrl: string, limit?: number, autoFinish?: boolean,
 *   log?: (event: string, fields?: Record<string, unknown>) => void,
 * }} options
 */
export async function dispatchJourneyNotifications({ claim, finish, send, baseUrl, limit = 10, autoFinish = false, log = () => {} }) {
  const summary = { claimed: 0, sent: 0, retry: 0, failed: 0, skipped: 0 };
  const rows = await claim(limit);
  summary.claimed = rows.length;
  for (const row of rows) {
    let outcome = 'failed', messageId = null, error = null;
    try {
      const email = renderJourneyEmail({ kind: row.kind, journeyId: row.journey_id, service: row.service, startsAt: row.starts_at, endsAt: row.ends_at }, { baseUrl, autoFinish });
      const result = await send({ to: row.email, ...email, idempotencyKey: `skycar-journey-notification-${row.id}` });
      outcome = result.outcome; messageId = result.messageId ?? null; error = result.error ?? null;
    } catch {
      outcome = 'failed'; error = 'RENDER_FAILED';
    }
    try {
      const status = await finish(row.id, outcome, messageId, error);
      summary[status === 'pending' ? 'retry' : status] = (summary[status === 'pending' ? 'retry' : status] ?? 0) + 1;
    } catch {
      // The row stays 'sending' and is reclaimed after 10 minutes; the provider idempotency key stops a
      // second copy of a message that was in fact delivered.
      log('notification_finish_failed', { id: row.id });
    }
    if (outcome !== 'sent') log('notification_not_sent', { id: row.id, kind: row.kind, outcome, error });
  }
  return summary;
}

export function supabaseNotificationStore(db) {
  return {
    async claim(limit) {
      const result = await db.rpc('care_claim_journey_notifications', { p_limit: limit });
      if (result.error) throw new Error('NOTIFICATION_CLAIM_FAILED');
      return Array.isArray(result.data) ? result.data : [];
    },
    async finish(id, outcome, messageId, error) {
      const result = await db.rpc('care_finish_journey_notification', { p_id: id, p_outcome: outcome, p_provider_message_id: messageId, p_error: error });
      if (result.error) throw new Error('NOTIFICATION_FINISH_FAILED');
      return result.data;
    },
  };
}
