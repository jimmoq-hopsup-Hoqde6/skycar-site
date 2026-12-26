// Emails that say a chat message is waiting. They never hold the message itself. The database decides who is due one:
// one email for each run of unread messages, and none while the reader is in the conversation.
import { renderJourneyEmail } from './templates.mjs';

/**
 * @param {{ db: any, send: (message: any) => Promise<{ outcome: string }>, baseUrl: string, limit?: number, journeyId?: string | null }} options
 */
export async function sendMessageEmails({ db, send, baseUrl, limit = 10, journeyId = null }) {
  const claimed = await db.rpc('care_message_emails_claim', { p_limit: limit, p_journey: journeyId });
  if (claimed.error) throw new Error('MESSAGE_EMAIL_CLAIM_FAILED');
  const summary = { claimed: claimed.data.length, sent: 0 };
  for (const row of claimed.data) {
    let outcome = 'failed';
    try {
      const email = renderJourneyEmail({ kind: row.reader === 'technician' ? 'new_message_technician' : 'new_message', journeyId: row.journey_id, service: '', startsAt: null, endsAt: null }, { baseUrl });
      ({ outcome } = await send({ to: row.email, ...email, idempotencyKey: `skycar-message-${row.journey_id}-${row.reader}-${row.first_id}` }));
    } catch { /* recorded as failed */ }
    if (outcome === 'sent') summary.sent += 1;
    else console.warn(JSON.stringify({ event: 'message_email_not_sent', journey_id: row.journey_id, reader: row.reader, outcome }));
    const finished = await db.rpc('care_message_email_finish', { p_journey: row.journey_id, p_expert: row.expert_id, p_reader: row.reader, p_last_id: row.last_id, p_outcome: outcome });
    // Tried again after 10 minutes. The same key stops the email provider from sending a second copy.
    if (finished.error) console.warn(JSON.stringify({ event: 'message_email_finish_failed', journey_id: row.journey_id }));
  }
  return summary;
}
