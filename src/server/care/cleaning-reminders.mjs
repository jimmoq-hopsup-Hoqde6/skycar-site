// One email a week before each visit of a regular cleaning plan (D-042). Runs from the scheduled call, only while email is on.
import { renderJourneyEmail } from '../notifications/templates.mjs';

/** @param {{ db: any, send: (message: any) => Promise<{ outcome: string }>, baseUrl: string, limit?: number }} options */
export async function remindCleans({ db, send, baseUrl, limit = 25 }) {
  const summary = { reminded: 0, failed: 0 };
  const due = await db.rpc('care_cleaning_plans_due', { p_limit: limit });
  if (due.error) throw new Error('CLEANING_PLANS_DUE_FAILED');
  for (const row of due.data ?? []) {
    let outcome = 'retry';
    try {
      const message = renderJourneyEmail({ kind: 'clean_due', journeyId: row.journey_id, service: 'cleaning', startsAt: row.next_at, endsAt: null }, { baseUrl });
      ({ outcome } = await send({ to: row.email, ...message, idempotencyKey: `skycar-clean-due-${row.plan_id}-${Date.parse(row.next_at)}` }));
    } catch { /* tried again on the next run */ }
    if (outcome === 'sent') summary.reminded++;
    else { summary.failed++; console.error(JSON.stringify({ event: 'cleaning_reminder_not_sent', plan_id: row.plan_id, outcome })); }
    // An address that can't get email is not tried every ten minutes. The same key stops a second copy if this fails.
    if (outcome !== 'retry') await db.rpc('care_cleaning_plan_reminded', { p_plan: row.plan_id, p_for: row.next_at });
  }
  return summary;
}
