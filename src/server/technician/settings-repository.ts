import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { requireStaffStep } from '@/server/auth/staff-step';
import { featureEnabled, requireSupabasePublicConfig } from '@/server/env';
import { googleCalendar } from '@/server/google/calendar';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { finishClosedAccounts } from './closed-accounts.mjs';
import { createSettingsHandlers, settingsFault } from './settings-http.mjs';

type Command = { action: 'hide' | 'show' } | { action: 'save'; description: string; phone: string | null } | { action: 'send'; details: Record<string, string> };

async function signedIn(expected?: string) {
  if (!featureEnabled('CARE')) throw settingsFault('UNAVAILABLE');
  const session = await createSupabaseServerClient();
  const { data, error } = await session.auth.getUser();
  if (error || !data.user) throw settingsFault('UNAUTHENTICATED');
  if (expected !== undefined && data.user.id !== expected) throw settingsFault('FORBIDDEN');
  return { session, actor: data.user.id, email: data.user.email ?? null, db: createSupabaseTrustedServerClient() };
}
function result<T>({ data, error }: { data: T; error: { code?: string; message: string } | null }): T {
  if (error) throw settingsFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return data;
}

async function read() {
  const { actor, email, db } = await signedIn();
  // The database checks the technician role and link here and in every change below.
  return { account: actor, data: { ...result(await db.rpc('care_technician_settings', { p_actor: actor })), email } };
}
async function save(command: Command, account: string) {
  const { actor, email, db } = await signedIn(account);
  const saved = command.action === 'save' ? await db.rpc('care_technician_details_save', { p_actor: actor, p_description: command.description, p_phone: command.phone })
    : command.action === 'send' ? await db.rpc('care_technician_change_send', { p_actor: actor, p_details: command.details })
    : await db.rpc('care_technician_visibility', { p_actor: actor, p_hidden: command.action === 'hide' });
  return { account: actor, data: { ...result(saved), email } };
}

/** A signed-in phone alone isn't enough: whoever picks it up must also know the password. Returns a sign-in that the browser never sees. */
async function provePassword(actor: string, email: string | null, password: string) {
  if (!email) throw settingsFault('UNAVAILABLE');
  const { url, publishableKey } = requireSupabasePublicConfig();
  const client = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw settingsFault(error.code === 'invalid_credentials' ? 'WRONG_PASSWORD' : error.status === 429 ? 'TOO_MANY_TRIES' : 'UNAVAILABLE');
  if (data.user?.id !== actor) throw settingsFault('FORBIDDEN');
  return client;
}

async function changePassword(input: { current: string; password: string }, account: string) {
  const { session, actor, email, db } = await signedIn(account);
  result(await db.rpc('care_technician_settings', { p_actor: actor }));
  const fresh = await provePassword(actor, email, input.current);
  const { error } = await fresh.auth.updateUser({ password: input.password });
  if (error) {
    await fresh.auth.signOut({ scope: 'local' }).catch(() => {});
    throw settingsFault(error.code === 'weak_password' ? 'WEAK_PASSWORD' : error.code === 'same_password' ? 'SAME_PASSWORD' : 'UNAVAILABLE');
  }
  // Saved from here on. Everyone else who is signed in, and the sign-in above, is signed out.
  try { await session.auth.signOut({ scope: 'others' }); } catch { /* they stay signed in until their time is up */ }
}

async function close(input: { current: string }, account: string) {
  const { session, actor, email, db } = await signedIn(account);
  const fresh = await provePassword(actor, email, input.current);
  await fresh.auth.signOut({ scope: 'local' }).catch(() => {});
  const before = await db.rpc('care_technician_settings', { p_actor: actor });
  // FORBIDDEN also means "already deleted": then only the rest is still to do.
  if (!before.error) {
    const { open } = before.data;
    if (open.bookings || open.unfinished || open.unpaid || open.guarantee_until || open.reserve_cents) throw settingsFault('ACCOUNT_BUSY');
    // Google is told while we still have its permission. Without it the account can be deleted too.
    try { await googleCalendar.disconnect(actor); } catch { console.warn(JSON.stringify({ event: 'google_calendar_disconnect_failed' })); }
  }
  result(await db.rpc('care_technician_close_account', { p_actor: actor }));
  try { await session.auth.signOut({ scope: 'global' }); } catch { /* the account can't do anything any more */ }
  await finishClosedAccounts(db, actor);
}

async function changes() {
  const { session, actor, db } = await signedIn();
  await requireStaffStep(session);
  const queue = await db.rpc('care_technician_change_queue', { p_actor: actor });
  if (queue.error?.message === 'FORBIDDEN') throw settingsFault('STAFF_ONLY');
  return result(queue);
}
async function decide(input: { id: string; decision: string; note: string | null }) {
  const { session, actor, db } = await signedIn();
  await requireStaffStep(session);
  return result(await db.rpc('care_technician_change_decide', { p_actor: actor, p_id: input.id, p_decision: input.decision, p_note: input.note }));
}

export const settingsApi = createSettingsHandlers({ read, save, changePassword, close, changes, decide });
