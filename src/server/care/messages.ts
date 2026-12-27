import 'server-only';
// Messages between the customer and a technician, from the technician's first quote; see docs/MESSAGES.md. The database checks again who
// this is and whether the booking is open for messages.
import { personalDetailsAcross } from '@/domain/care/personal-details.mjs';
import { readMessageCommand, readMessagesView } from '@/domain/care/messages.mjs';
import { featureEnabled } from '@/server/env';
import { kickMessageEmails } from '@/server/notifications/run';
import type { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { JourneyError, commandBody } from './journey/http';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
type Role = 'customer' | 'technician' | 'staff';
type Person = { db: Db; id: string; role: Role; actor: string | null; guestKey?: string | null; expert?: string | null };
const SPLIT_WINDOW_MS = 30 * 60_000;

async function rpc(person: Person, name: string, extra: Record<string, unknown> = {}) {
  const { data, error } = await person.db.rpc(name, { p_role: person.role, p_actor: person.actor, p_guest_key: person.guestKey ?? null, p_journey: person.id, ...(person.role === 'staff' ? {} : { p_expert: person.expert ?? null }), ...extra });
  if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return data;
}

/** The caller has already checked that this person may open the booking. */
export async function readMessages(person: Person) {
  if (!featureEnabled('CHAT')) return readMessagesView({ enabled: false, open: false, unread: 0, messages: [] });
  return readMessagesView({ enabled: true, ...await rpc(person, 'care_message_list') });
}

export async function runMessageCommand(request: Request, person: Person) {
  const body = await commandBody(request);
  if (!featureEnabled('CHAT') || person.role === 'staff') throw new JourneyError('NOT_FOUND');
  let command;
  try { command = readMessageCommand(body); } catch { throw new JourneyError('VALIDATION_FAILED'); }
  if (command.action === 'read') await rpc(person, 'care_message_read', { p_up_to: command.up_to });
  else {
    // A repeated send must not be read as a number split over two messages.
    const earlier = person.db.from('care_messages').select('body').eq('journey_id', person.id).eq('sender', person.role).neq('message_key', command.id);
    // Several technicians can be talking to this customer. Only this conversation counts.
    const recent = await (person.expert ? earlier.eq('expert_id', person.expert) : earlier)
      .gt('created_at', new Date(Date.now() - SPLIT_WINDOW_MS).toISOString()).order('id', { ascending: false }).limit(10);
    if (recent.error) throw new JourneyError('UNAVAILABLE');
    if (personalDetailsAcross(recent.data.map(item => item.body).reverse(), command.body)) throw new JourneyError('PERSONAL_DETAILS');
    await rpc(person, 'care_message_send', { p_key: command.id, p_body: command.body });
    kickMessageEmails(person.id);
  }
  return readMessages(person);
}

/** Bookings in a list with something new. An extra: the list works without it. */
export async function unreadMessages(db: Db, role: 'customer' | 'technician', ids: string[], actor: string | null = null): Promise<string[]> {
  if (!featureEnabled('CHAT') || !ids.length) return [];
  const { data, error } = await db.rpc('care_message_unread', { p_role: role, p_journeys: ids, p_actor: actor });
  return error || !Array.isArray(data) ? [] : data;
}
