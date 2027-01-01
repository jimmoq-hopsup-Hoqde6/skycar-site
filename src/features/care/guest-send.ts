import { guestReceipt } from '@/domain/care/guest.mjs';

export type GuestAttempt = { key: string; body: string; photos: File[] };
export type GuestReceipt = { id: string; stage: string; created_at: string };
type Rejected = { message: string; retryable: boolean; code?: string };
const PATH = '/api/v1/care/guest-requests', ASK_EVERY = 8000;

/** True when the request says when the customer needs it. That has to be saved as well before it counts as sent. */
export const asksWhen = (body: string) => 'needed' in JSON.parse(body);

/** Asks whether a request arrived. Small enough for one bar of signal. Null: not saved. Throws when there is no answer. */
export async function findGuestRequest(key: string, photos: number, signal?: AbortSignal, needed = false): Promise<GuestReceipt | null> {
  const limit = AbortSignal.timeout(20_000);
  const response = await fetch(`${PATH}/status?photos=${photos}${needed ? '&needed=1' : ''}`, { method: 'POST', headers: { 'Idempotency-Key': key }, cache: 'no-store', credentials: 'same-origin', signal: signal ? AbortSignal.any([signal, limit]) : limit });
  if (!response.ok) throw new Error('No answer');
  const { data } = await response.json();
  return data === null ? null : guestReceipt(data);
}

/**
 * Sends the request and, while waiting, asks whether it has arrived: on a weak signal the request often gets through
 * but the answer doesn't. Every try uses the same key, so nothing is sent twice. Throws when the result is unknown.
 */
export async function sendGuestRequest({ key, body, photos }: GuestAttempt): Promise<GuestReceipt | Rejected> {
  const stop = new AbortController(), needed = asksWhen(body);
  const post = async () => {
    const upload = new FormData();
    upload.set('details', body);
    photos.forEach(photo => upload.append('photos', photo));
    const response = await fetch(PATH, {
      method: 'POST', headers: { ...(photos.length ? {} : { 'Content-Type': 'application/json' }), 'Idempotency-Key': key },
      body: photos.length ? upload : body, cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.any([stop.signal, AbortSignal.timeout(photos.length ? 120_000 : 30_000)]),
    });
    const result = await response.json();
    if (response.ok) return guestReceipt(result.data) as GuestReceipt;
    return { code: result.error?.code, message: typeof result.error?.message === 'string' ? result.error.message : 'Your request has not been confirmed.', retryable: typeof result.error?.retryable === 'boolean' ? result.error.retryable : response.status >= 500 };
  };
  const arrived = new Promise<GuestReceipt>(resolve => {
    let asking = false;
    const timer = window.setInterval(() => {
      if (asking) return;
      asking = true;
      findGuestRequest(key, photos.length, stop.signal, needed).then(found => { if (found) resolve(found); }).catch(() => { /* asked again */ }).finally(() => { asking = false; });
    }, ASK_EVERY);
    stop.signal.addEventListener('abort', () => window.clearInterval(timer));
  });
  try { return await Promise.race([post(), arrived]); } finally { stop.abort(); }
}
