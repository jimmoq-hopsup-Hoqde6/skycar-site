// What this phone remembers about requests sent without an account, so they can be found again after closing the page.
// Only the car, the request number and the private code of a request still being sent. Never contact details or photos.
const PENDING = 'skycar-sending', SENT = 'skycar-requests';
const KEEP = 30 * 86400000; // as long as the cookie that opens the request
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Sending = { key: string; photos: number; vehicle: string; at: number };
export type Sent = { id: string; vehicle: string; at: number };

function read(name: string): unknown { try { return JSON.parse(localStorage.getItem(name) ?? 'null'); } catch { return null; } }
function write(name: string, value: unknown) { try { if (value === null) localStorage.removeItem(name); else localStorage.setItem(name, JSON.stringify(value)); } catch { /* private browsing: nothing is remembered */ } }
const fresh = (item: { vehicle?: unknown; at?: unknown } | null | undefined) => typeof item?.vehicle === 'string' && typeof item.at === 'number' && Date.now() - item.at < KEEP;

export function readSending(): Sending | null {
  const item = read(PENDING) as Sending | null;
  return fresh(item) && UUID.test(item!.key) && Number.isInteger(item!.photos) ? item : null;
}
export const rememberSending = (item: Omit<Sending, 'at'>) => write(PENDING, { ...item, at: Date.now() });
export const forgetSending = () => write(PENDING, null);

export function readSent(): Sent[] {
  const items = read(SENT);
  return Array.isArray(items) ? (items as Sent[]).filter(item => fresh(item) && UUID.test(item.id)).slice(0, 3) : [];
}

// The same words as in My Jobs, for a request that isn't in an account.
const STATUS: Record<string, string> = {
  review: 'Waiting for quotes', quotes_ready: 'Quotes ready', booking_requested: 'Appointment requested', to_pay: 'Pay to keep your time', scheduled: 'Appointment confirmed',
  in_progress: 'Service in progress', completed: 'Service finished', cancellation_requested: 'Cancellation requested', cancelled: 'Request cancelled',
};
export const sentStatus = (state?: string) => state && Object.hasOwn(STATUS, state) ? STATUS[state] : null;
/** Held until it's paid is never the same as confirmed. */
export const stateOf = (data?: { state?: unknown; pay?: unknown } | null) => typeof data?.state !== 'string' ? null : data.pay === true ? 'to_pay' : data.state;
/** The next step is the customer's: choose, pay or sign off. */
export const needsCustomer = (state: string | null) => state !== null && ['quotes_ready', 'to_pay', 'completed'].includes(state);
/** Where a request sent from this phone stands. Null when there is no answer. */
export async function sentState(id: string): Promise<string | null> {
  try {
    const response = await fetch(`/api/v1/care/journey/${encodeURIComponent(id)}/replies`, { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(20_000) });
    const data = response.ok ? (await response.json()).data : null;
    return stateOf(data);
  } catch { return null; }
}
export function rememberSent(id: string, vehicle: string, at: string) {
  write(SENT, [{ id, vehicle, at: Date.parse(at) }, ...readSent().filter(item => item.id !== id)].slice(0, 3));
  forgetSending();
}
