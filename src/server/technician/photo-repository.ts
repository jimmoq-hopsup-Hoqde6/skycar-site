import 'server-only';
import { randomUUID } from 'node:crypto';
import { requireStaffStep } from '@/server/auth/staff-step';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { photoFault } from './photo-http.mjs';
import { removeTechnicianPhoto, storeTechnicianPhoto, technicianPhotoFile } from './photo-files.mjs';

async function account() {
  const session = await createSupabaseServerClient();
  const { data, error } = await session.auth.getUser();
  if (error || !data.user) throw photoFault('UNAUTHENTICATED');
  return { session, actor: data.user.id, db: createSupabaseTrustedServerClient() };
}
function result<T>({ data, error }: { data: T; error: { code?: string; message: string } | null }): T {
  if (error) throw photoFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return data;
}

export async function readPhotoState() {
  const { actor, db } = await account();
  return result(await db.rpc('care_technician_photo_state', { p_actor: actor }));
}
export async function savePhoto(bytes: Buffer) {
  const { actor, db } = await account();
  // Only technicians and, while applications are open, people applying to be one.
  const roles = result(await db.from('user_roles').select('role').eq('user_id', actor));
  if (!roles?.some(row => row.role === 'technician' || (row.role === 'customer' && featureEnabled('ACCOUNTS')))) throw photoFault('FORBIDDEN');
  const id = randomUUID();
  if (!await storeTechnicianPhoto(db, actor, id, bytes)) throw photoFault('UNAVAILABLE');
  const saved = await db.rpc('care_technician_photo_save', { p_actor: actor, p_id: id });
  // A refusal is certain, so the new file goes. After any other failure it may have been recorded, so it stays.
  if (saved.error?.code === 'P0001') await removeTechnicianPhoto(db, actor, id);
  await removeTechnicianPhoto(db, actor, result(saved).remove);
  return result(await db.rpc('care_technician_photo_state', { p_actor: actor }));
}
export async function viewPhoto(id: string) {
  const { session, actor, db } = await account();
  const owner = result(await db.rpc('care_technician_photo_owner', { p_actor: actor, p_id: id }));
  if (!owner) throw photoFault('NOT_FOUND');
  if (owner !== actor) await requireStaffStep(session);
  const bytes = await technicianPhotoFile(db, owner, id);
  if (!bytes) throw photoFault('UNAVAILABLE');
  return bytes;
}
export async function listPhotos() {
  const { session, actor, db } = await account();
  await requireStaffStep(session);
  return result(await db.rpc('care_technician_photo_queue', { p_actor: actor }));
}
export async function decidePhoto(input: { id: string; decision: string; note: string | null }) {
  const { session, actor, db } = await account();
  await requireStaffStep(session);
  const decided = result(await db.rpc('care_technician_photo_decide', { p_actor: actor, p_id: input.id, p_decision: input.decision, p_note: input.note }));
  await removeTechnicianPhoto(db, decided.user_id, decided.remove);
  return { status: input.decision };
}
