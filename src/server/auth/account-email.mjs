// The sign-up and password reset emails. Supabase makes the one-time link and Skycar sends it through the same
// Resend account as every other email, so Supabase needs no email sender, templates or redirect addresses.
import { createHash, createHmac } from 'node:crypto';
import { emailHtml } from '../notifications/templates.mjs';
import { visitorOf } from '../quoting/photo-check-limit.ts';

/** Limits for any 24 hours. The total leaves room for booking emails in Resend's free 100 a day; raise it with the plan. */
export const ACCOUNT_EMAIL_LIMITS = { perRecipient: 5, perVisitor: 20, total: 60 };

const copy = {
  signup: {
    subject: 'Finish creating your Skycar account', heading: 'Welcome to Skycar',
    line: 'Confirm your email address and choose a password to finish creating your account.', action: 'Choose a password',
    ignore: 'If you didn’t ask for a Skycar account, you can ignore this email.',
  },
  existing: {
    subject: 'You already have a Skycar account', heading: 'You already have an account',
    line: 'Someone, probably you, tried to create a Skycar account with this email address, but it already has one. Sign in as usual, or choose a new password here.', action: 'Choose a new password',
    ignore: 'If this wasn’t you, you can ignore this email. Your password stays the same.',
  },
  recovery: {
    subject: 'Reset your Skycar password', heading: 'Reset your password',
    line: 'Choose a new password for your Skycar account.', action: 'Choose a new password',
    ignore: 'If you didn’t ask for this, you can ignore this email. Your password stays the same.',
  },
};

export function renderAccountEmail(kind, link) {
  if (!Object.hasOwn(copy, kind)) throw new Error('UNKNOWN_KIND');
  const { subject, heading, line, action, ignore } = copy[kind];
  const once = 'The link works once and for a short time.';
  return { subject, text: `${heading}\n\n${line}\n\n${action}: ${link}\n\n${once} ${ignore}\n\nSkycar car care`,
    html: emailHtml({ heading, body: [line, once], link, action, footer: ignore }) };
}

/** Sends one account email, trying twice. Returns whether Resend accepted it. */
export async function sendAccountEmail({ kind, to, link, send, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const message = { to, ...renderAccountEmail(kind, link), idempotencyKey: `skycar-account-${createHash('sha256').update(link).digest('hex').slice(0, 32)}` };
  let result = await send(message);
  if (result.outcome === 'retry') { await wait(500); result = await send(message); }
  if (result.outcome !== 'sent') console.error(JSON.stringify({ event: 'account_email_not_sent', kind, reason: result.error }));
  return result.outcome === 'sent';
}

/** Throws when the count can't be kept, so no email goes out without a limit. */
export function createAccountEmailLimit({ db, secret, limits = ACCOUNT_EMAIL_LIMITS }) {
  return async (email, address) => {
    const hash = value => createHmac('sha256', secret()).update(`account-email:${value}`).digest('hex');
    const { data, error } = await db().rpc('account_email_take', {
      p_recipient: hash(`to:${email}`), p_visitor: hash(`from:${visitorOf(address)}`),
      p_per_recipient: limits.perRecipient, p_per_visitor: limits.perVisitor, p_total: limits.total,
    });
    if (error || !['ok', 'recipient_reached', 'visitor_reached', 'total_reached'].includes(data)) throw new Error('account email limit unavailable');
    return data;
  };
}
