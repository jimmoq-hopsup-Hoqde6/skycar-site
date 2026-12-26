// Gift voucher emails: a copy for the person who paid, and one for the person it is for.
import { emailBrand } from '../notifications/brand.mjs';
import { displayCode, lastDay, voucherMoney } from '../../domain/vouchers/voucher.mjs';

const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const VOUCHER_EMAIL_KINDS = Object.freeze(['buyer', 'recipient']);

export function renderVoucherEmail({ kind, code, view_token: token, amount_cents: amount, expires_at: expires, recipient_name: recipient, buyer_name: buyer, recipient_email: sentTo, message }, { baseUrl }) {
  if (!VOUCHER_EMAIL_KINDS.includes(kind)) throw new Error('UNKNOWN_KIND');
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' && base.hostname !== 'localhost') throw new Error('INVALID_BASE_URL');
  const forBuyer = kind === 'buyer', money = voucherMoney(amount), until = lastDay(expires);
  // The token sits after #, so it never reaches a server log.
  const link = `${new URL('/vouchers/view', base)}#${token}`;
  const heading = forBuyer ? `Your ${money} gift voucher is ready` : `${buyer} sent you a ${money} Skycar voucher`;
  const lines = forBuyer
    ? [sentTo ? `We’ve also emailed it to ${recipient} at ${sentTo}.` : `Print it or forward this email to ${recipient}.`]
    : ['Use it for a scratch or dent repair, or a car clean, at your place. Enter the code when you pay for your booking.'];
  const terms = `Anyone with the code can use it, so keep it safe. If a job costs less than the voucher, the rest stays on it until it expires.`;
  const text = [heading, '', ...(forBuyer || !message ? [] : [`“${message}”`, '']), ...lines, '', `Code: ${displayCode(code)}`, `Value: ${money}`, `Use by: ${until}`, '', `Open the voucher: ${link}`, '', terms, '', '— Skycar car care'].join('\n');
  const row = (content, style) => `<tr><td style="${style}">${content}</td></tr>`;
  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
${emailBrand(base)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:0 0 12px 12px;padding:12px 28px 28px">
${[
    row(escapeHtml(heading), 'padding-top:16px;font-size:22px;font-weight:700'),
    ...(forBuyer || !message ? [] : [row(`“${escapeHtml(message).replace(/\n/g, '<br>')}”`, 'padding-top:12px;font-size:16px;line-height:1.5;font-style:italic')]),
    ...lines.map(line => row(escapeHtml(line), 'padding-top:12px;font-size:16px;line-height:1.5')),
    row(escapeHtml(displayCode(code)), 'padding-top:24px;font-size:24px;font-weight:700;letter-spacing:.06em'),
    row(escapeHtml(`${money} · Use by ${until}`), 'padding-top:6px;font-size:16px;font-weight:700'),
    row(`<a href="${escapeHtml(link)}" style="display:inline-block;background:#0b0c0e;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">Open the voucher</a>`, 'padding-top:24px'),
    row(escapeHtml(terms), 'padding-top:24px;font-size:14px;line-height:1.5;color:#4b5563'),
  ].join('\n')}
</table></td></tr></table></body></html>`;
  return { subject: heading.replace(/\s+/g, ' '), text, html };
}

/**
 * Sends due voucher emails. Same retry rules as journey emails: see dispatcher.mjs.
 * @param {{
 *   claim: (limit: number) => Promise<any[]>, finish: (id: string, outcome: string, error: string | null) => Promise<unknown>,
 *   send: (message: any) => Promise<{ outcome: string, error?: string | null }>, baseUrl: string, limit?: number,
 *   log?: (event: string, fields?: Record<string, unknown>) => void,
 * }} options
 */
export async function dispatchVoucherEmails({ claim, finish, send, baseUrl, limit = 10, log = () => {} }) {
  const summary = { claimed: 0, sent: 0 };
  for (const row of await claim(limit)) {
    summary.claimed++;
    let result;
    try { result = await send({ to: row.to, ...renderVoucherEmail(row, { baseUrl }), idempotencyKey: `skycar-voucher-email-${row.email_id}` }); }
    catch { result = { outcome: 'failed', error: 'RENDER_FAILED' }; }
    if (result.outcome === 'sent') summary.sent++;
    else log('voucher_email_not_sent', { id: row.email_id, kind: row.kind, outcome: result.outcome, error: result.error ?? null });
    // If this fails the row is picked up again later; the provider key stops a second copy.
    try { await finish(row.email_id, result.outcome, result.error ?? null); } catch { log('voucher_email_finish_failed', { id: row.email_id }); }
  }
  return summary;
}
