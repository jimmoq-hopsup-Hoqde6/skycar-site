// The email that says a technician has unlocked their reward (docs/GOALS.md). It doesn't say what the reward is.
// The database decides who is due one, and hands the same person out again after 10 minutes until it went out.
import { emailHtml } from '../notifications/templates.mjs';

/** @param {string} baseUrl */
export function renderRewardEmail(baseUrl) {
  const heading = 'You’ve unlocked a reward', action = 'Collect your reward';
  const body = ['You’ve reached your first $5,000 of turnover with Skycar. Thank you for the great work.', 'We’ll send your reward to your home. What’s inside is a surprise.', 'Open Skycar and tell us where to send it.'];
  const link = new URL('/technician/goals', baseUrl).toString();
  return { subject: 'You’ve unlocked a reward from Skycar', text: [heading, '', ...body, '', `${action}: ${link}`, '', '— Skycar car care'].join('\n'),
    html: emailHtml({ heading, body, link, action, footer: 'You’re receiving this because you’re a Skycar technician.' }) };
}

/** @param {{ db: any, send: (message: any) => Promise<{ outcome: string }>, baseUrl: string, limit?: number }} options */
export async function sendRewardEmails({ db, send, baseUrl, limit = 10 }) {
  const due = await db.rpc('technician_packs_to_tell', { p_limit: limit });
  if (due.error) throw new Error('REWARD_EMAIL_CLAIM_FAILED');
  const summary = { claimed: due.data.length, sent: 0 };
  for (const row of due.data) {
    let outcome = 'failed';
    try { ({ outcome } = await send({ to: row.email, ...renderRewardEmail(baseUrl), idempotencyKey: `skycar-reward-${row.expert_id}` })); } catch { /* tried again later */ }
    if (outcome !== 'sent') { console.warn(JSON.stringify({ event: 'reward_email_not_sent', expert_id: row.expert_id, outcome })); continue; }
    summary.sent += 1;
    const told = await db.rpc('technician_pack_told', { p_expert: row.expert_id });
    if (told.error) console.warn(JSON.stringify({ event: 'reward_email_finish_failed', expert_id: row.expert_id }));
  }
  return summary;
}
