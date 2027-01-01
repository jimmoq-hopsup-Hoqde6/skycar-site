// Text messages through Mobile Message, an Australian service (https://mobilemessage.com.au/api-documentation). Plain fetch, no new dependency.
// Returns a word, never the provider's text, the number or a key. Skycar's other emails are in email-sender.mjs.

/** @returns {(message: { to: string, text: string, key: string }) => Promise<'sent' | 'refused' | 'no_credit' | 'not_set_up' | 'unavailable'>} */
export function createTextSender({ username, password, sender, fetchImpl = fetch, timeoutMs = 10000 }) {
  return async ({ to, text, key }) => {
    if (!username?.trim() || !password?.trim() || !/^(?:[A-Za-z0-9]{3,11}|\+?\d{8,15})$/.test(sender?.trim() ?? '')) return 'not_set_up';
    try {
      const response = await fetchImpl('https://api.mobilemessage.com.au/v1/messages', {
        method: 'POST', signal: AbortSignal.timeout(timeoutMs),
        headers: { Authorization: `Basic ${Buffer.from(`${username.trim()}:${password.trim()}`).toString('base64')}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ messages: [{ to, message: text, sender: sender.trim(), custom_ref: key }] }),
      });
      if (response.status === 401) return 'not_set_up';
      if (response.status === 403) return 'no_credit';
      if (!response.ok) return 'unavailable';
      return (await response.json())?.results?.[0]?.status === 'success' ? 'sent' : 'refused';
    } catch { return 'unavailable'; }
  };
}
