// Email provider adapter (#52). Resend over plain fetch, so no new dependency. Returns a result
// object instead of throwing, and never includes provider text, addresses or keys in it.

export class EmailSendResult {
  constructor(outcome, { messageId = null, error = null } = {}) { this.outcome = outcome; this.messageId = messageId; this.error = error; }
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
export function isSendableEmail(value) { return typeof value === 'string' && value.length <= 254 && EMAIL.test(value); }

export function createResendSender({ apiKey, from, replyTo, fetchImpl = fetch, timeoutMs = 10000 }) {
  if (typeof apiKey !== 'string' || !/^re_[A-Za-z0-9_]{10,}$/.test(apiKey.trim())) throw new Error('EMAIL_CONFIG_INVALID');
  if (typeof from !== 'string' || !from.includes('@')) throw new Error('EMAIL_CONFIG_INVALID');
  const key = apiKey.trim();
  /** @param {{ to: any, subject: string, text: string, html: string, idempotencyKey: string, attachments?: { filename: string, content: string }[], replyToCustomer?: string }} message */
  return async function send({ to, subject, text, html, idempotencyKey, attachments = undefined, replyToCustomer = undefined }) {
    if (!isSendableEmail(to)) return new EmailSendResult('skipped', { error: 'NO_VALID_ADDRESS' });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        signal: controller.signal,
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({ from, to: [to], subject, text, html, ...(replyToCustomer ?? replyTo ? { reply_to: replyToCustomer ?? replyTo } : {}), ...(attachments?.length ? { attachments } : {}) }),
      });
      if (response.ok) {
        let id = null;
        try { const data = await response.json(); id = typeof data?.id === 'string' ? data.id.slice(0, 200) : null; } catch { /* sent; id unknown */ }
        return new EmailSendResult('sent', { messageId: id });
      }
      if (response.status === 429 || response.status >= 500) return new EmailSendResult('retry', { error: `PROVIDER_HTTP_${response.status}` });
      if (response.status === 401 || response.status === 403) return new EmailSendResult('retry', { error: 'PROVIDER_AUTH' });
      return new EmailSendResult('failed', { error: `PROVIDER_HTTP_${response.status}` });
    } catch (error) {
      return new EmailSendResult('retry', { error: error?.name === 'AbortError' ? 'PROVIDER_TIMEOUT' : 'PROVIDER_NETWORK' });
    } finally {
      clearTimeout(timer);
    }
  };
}

// Test and dry-run sink: records what would be sent, sends nothing.
export function createRecordingSender() {
  const sent = [];
  const send = async message => {
    if (!isSendableEmail(message.to)) return new EmailSendResult('skipped', { error: 'NO_VALID_ADDRESS' });
    sent.push(message);
    return new EmailSendResult('sent', { messageId: `test_${sent.length}` });
  };
  return { send, sent };
}
