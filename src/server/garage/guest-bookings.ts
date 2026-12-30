import 'server-only';
import { randomUUID } from 'node:crypto';
import { unreadMessages } from '@/server/care/messages';
import { createSupabaseServerClient, type createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { answerGuestBooking, guestBookings } from './guest-bookings.mjs';

type Trusted = ReturnType<typeof createSupabaseTrustedServerClient>;
type Waiting = { id: string; vehicle: string; service: string; created_at: string };

/** What the Garage and My Jobs show. The saved car stays on the server until it is added. */
export async function garageGuestBookings(trusted: Trusted, userId: string) {
  const { waiting, added } = await guestBookings(trusted, userId);
  const unread = new Set(await unreadMessages(trusted, 'customer', added.map((item: Waiting) => item.id)));
  return {
    waiting: waiting.map(({ id, vehicle, service, created_at }: Waiting) => ({ id, vehicle, service, created_at })),
    added: added.map((item: Waiting) => ({ ...item, new_messages: unread.has(item.id) })),
  };
}

/** Sent while signed in, with the account's own email: straight into the Garage. Otherwise nothing happens. */
export async function addOwnGuestBooking(trusted: Trusted, cookie: string | null, id: string) {
  if (!/(^|;\s*)sb-/.test(cookie ?? '')) return;
  try {
    const session = await createSupabaseServerClient();
    const { data } = await session.auth.getUser();
    if (data.user) await answerGuestBooking({ session, trusted, userId: data.user.id, id, mine: true, requestId: randomUUID() });
  } catch (error) {
    // NOT_FOUND: another email was typed, so the Garage doesn't show it either.
    if ((error as { code?: string }).code !== 'NOT_FOUND') console.error(JSON.stringify({ event: 'guest_booking_not_added', id }));
  }
}
