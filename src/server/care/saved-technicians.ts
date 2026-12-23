import 'server-only';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { readDevice } from './saved-technicians.mjs';

type Database = ReturnType<typeof createSupabaseTrustedServerClient>;
export type SavedOwner = { actor: string | null; device: string | null };

/** Whose list this is: the signed-in customer's, this browser's, or both. Staff and technicians have no list. */
export async function savedOwner(request: Request): Promise<SavedOwner> {
  const device = readDevice(request.headers.get('cookie'));
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) return { actor: null, device };
  const roles = await session.from('user_roles').select('role').eq('user_id', auth.data.user.id);
  if (roles.error) throw new Error('ROLES_UNAVAILABLE');
  const names = roles.data.map(row => row.role);
  return { actor: names.includes('customer') && !names.some(name => name === 'admin' || name === 'technician') ? auth.data.user.id : null, device };
}

/**
 * Records that the customer wants their saved technician asked first. Call it before the job is sent out.
 * Never throws: the request is already saved, and without this it simply goes to every matching technician.
 */
export async function askSavedTechnicianFirst(request: Request, requestId: string, expert: unknown, db: Database = createSupabaseTrustedServerClient()) {
  if (typeof expert !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(expert)) return;
  try {
    const { actor, device } = await savedOwner(request);
    if (!actor && !device) return;
    const { error } = await db.rpc('care_ask_first', { p_request: requestId, p_actor: actor, p_device: device, p_expert: expert });
    if (error) throw new Error('ASK_FIRST_FAILED');
  } catch { console.error(JSON.stringify({ event: 'ask_first_failed', id: requestId })); }
}
