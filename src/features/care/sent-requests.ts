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
export function rememberSent(id: string, vehicle: string, at: string) {
  write(SENT, [{ id, vehicle, at: Date.parse(at) }, ...readSent().filter(item => item.id !== id)].slice(0, 3));
  forgetSending();
}
