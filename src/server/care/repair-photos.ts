import 'server-only';
import { randomUUID } from 'node:crypto';
import { isCleanJpeg, isPictureId, readRepairGallery, REPAIR_PARTS, type RepairGallery } from '@/domain/care/repair-photos.mjs';
import { featureEnabled } from '@/server/env';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { JourneyError } from './journey/http';
import type { JourneyAccess } from './journey/repository';

type Db = JourneyAccess['db'];
export const repairPhotosOn = () => featureEnabled('CARE') && featureEnabled('REPAIR_PHOTOS');
const SIDES = ['before', 'after'] as const;
type Side = (typeof SIDES)[number];
const path = (picture: string, side: Side) => `repair-photos/${picture}/${side}.jpg`;
const bucket = (db: Db) => db.storage.from('private-media');
function result<T>({ data, error }: { data: T; error: { code?: string; message: string } | null }): T {
  if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return data;
}
/** A file left behind is private and no longer opens for anyone, so a failure is only noted. */
async function removeCopies(db: Db, picture: string | null) {
  if (!picture) return;
  const { error } = await bucket(db).remove(SIDES.map(side => path(picture, side)));
  if (error) console.error(JSON.stringify({ event: 'repair_photos_not_removed' }));
}

/** Each technician's newest public repairs. An extra: without it the page simply shows none. */
export async function repairGalleries(db: Db, experts: string[], limit: number): Promise<Record<string, RepairGallery>> {
  if (!repairPhotosOn() || !experts.length) return {};
  const { data, error } = await db.rpc('care_repair_gallery', { p_experts: [...new Set(experts)], p_limit: limit });
  if (error || !data || typeof data !== 'object') return {};
  return Object.fromEntries(Object.entries(data).flatMap(([id, value]) => { const gallery = readRepairGallery(value); return gallery ? [[id, gallery]] : []; }));
}

/** The picture itself, for anyone, while it is public. */
export async function publicRepairPhoto(picture: string, side: string) {
  if (!repairPhotosOn() || !isPictureId(picture) || !SIDES.includes(side as Side)) throw new JourneyError('NOT_FOUND');
  const db = createSupabaseTrustedServerClient();
  if (result(await db.rpc('care_repair_picture_is_public', { p_picture: picture })) !== true) throw new JourneyError('NOT_FOUND');
  const { data, error } = await bucket(db).download(path(picture, side as Side));
  if (error || !data) throw new JourneyError('UNAVAILABLE');
  return new Uint8Array(await data.arrayBuffer());
}

export async function setRepairShare(access: JourneyAccess, allow: boolean) {
  // Taking it back works even while the feature is switched off.
  if (allow && !repairPhotosOn()) throw new JourneyError('NOT_FOUND');
  const saved = result(await access.db.rpc('care_repair_share_set', { p_journey: access.id, p_actor: access.actor, p_guest_key: access.guestKey, p_allow: allow }));
  await removeCopies(access.db, saved.remove);
  return result(await access.db.rpc('care_repair_share_state', { p_journey: access.id }));
}

type Staff = { db: Db; actor: string };
export async function repairShareQueue({ db, actor }: Staff) {
  // Switched off, nothing is public, so there is nothing to check.
  if (!repairPhotosOn()) return { waiting: [], shown: [] };
  return result(await db.rpc('care_repair_share_queue', { p_actor: actor }));
}
export async function keepRepairPrivate({ db, actor }: Staff, journey: string) {
  const decided = result(await db.rpc('care_repair_share_decide', { p_actor: actor, p_journey: journey, p_picture: null, p_part: null }));
  await removeCopies(db, decided.remove);
}
export async function showRepair({ db, actor }: Staff, journey: string, form: FormData) {
  if (!repairPhotosOn()) throw new JourneyError('UNAVAILABLE');
  const part = form.get('part');
  const files = await Promise.all(SIDES.map(async side => { const file = form.get(side); return file instanceof File ? Buffer.from(await file.arrayBuffer()) : null; }));
  if (typeof part !== 'string' || !REPAIR_PARTS.includes(part) || form.get('checked') !== 'yes' || files.some(bytes => !bytes || !isCleanJpeg(bytes))) throw new JourneyError('REPAIR_PHOTOS_INVALID');
  const picture = randomUUID();
  const stored = await Promise.all(SIDES.map((side, i) => bucket(db).upload(path(picture, side), files[i]!, { contentType: 'image/jpeg', upsert: false })));
  if (stored.some(({ error }) => error)) { await removeCopies(db, picture); throw new JourneyError('UNAVAILABLE'); }
  const decided = await db.rpc('care_repair_share_decide', { p_actor: actor, p_journey: journey, p_picture: picture, p_part: part });
  // A refusal is certain, so the copies go. After any other failure they may be in use, so they stay.
  if (decided.error?.code === 'P0001') await removeCopies(db, picture);
  result(decided);
}
