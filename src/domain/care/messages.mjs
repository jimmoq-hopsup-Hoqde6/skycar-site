// Messages between the customer and the technician on a booking. Shared by the server and the pages.
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const whole = value => Number.isSafeInteger(value) && value >= 0;
export const MAX_MESSAGE = 1000;

/**
 * What the technician sees of the customer's contact details. With the chat on they write there, so the phone number is
 * left out. They always get the first name only, and the address goes too once the job is signed off (D-063). A return
 * visit brings it back.
 * @param {Record<string, string> | null} contact @param {boolean} chatOn @param {boolean} [finished]
 */
export function technicianContact(contact, chatOn, finished = false) {
  if (!contact) return contact;
  const shown = Object.entries(contact).filter(([key]) => !(key === 'phone' && (chatOn || finished)) && !(key === 'address' && finished));
  return Object.fromEntries(shown.map(([key, value]) => [key, key === 'name' ? value.trim().split(/\s+/)[0] : value]));
}

/** @returns {{ action: 'send', id: string, body: string } | { action: 'read', up_to: number }} */
export function readMessageCommand(value) {
  const keys = record(value) ? Object.keys(value).sort().join() : '';
  if (value?.action === 'send' && keys === 'action,body,id' && uuid(value.id) && typeof value.body === 'string') {
    // The database counts characters, not UTF-16 units, and trims spaces only.
    const body = value.body.replace(/\r\n?/g, '\n').replaceAll('\0', '').trim();
    if (body && [...body].length <= MAX_MESSAGE) return { action: 'send', id: value.id.toLowerCase(), body };
  }
  if (value?.action === 'read' && keys === 'action,up_to' && whole(value.up_to) && value.up_to > 0) return { action: 'read', up_to: value.up_to };
  throw new Error('Unsupported message command');
}

/**
 * `open`: new messages can be sent. `quote_id`: the quote the customer can book now, before they choose a technician.
 * `technician`: only for staff, who see every technician's conversation on the booking.
 * @returns {{ enabled: boolean, open: boolean, unread: number, messages: { id: number, sender: 'customer' | 'technician', body: string, created_at: string, technician?: string }[], quote_id?: string | null }}
 */
export function readMessagesView(value) {
  if (!record(value) || typeof value.enabled !== 'boolean' || typeof value.open !== 'boolean' || !whole(value.unread) || !Array.isArray(value.messages)
    || (value.quote_id !== undefined && value.quote_id !== null && !uuid(value.quote_id))
    || value.messages.some(item => !record(item) || !whole(item.id) || !['customer', 'technician'].includes(item.sender) || typeof item.body !== 'string' || !['undefined', 'string'].includes(typeof item.technician)
      || typeof item.created_at !== 'string' || !Number.isFinite(Date.parse(item.created_at)))) throw new Error('Unsupported messages');
  return value;
}
