import 'server-only';
import { createHash } from 'node:crypto';
import type { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { verifyCompletionEvidence } from './completion-evidence.mjs';
import { JourneyError } from './journey/http';

// The technician's before and after photos of a return visit (D-019). Each photo is a private file named after its own
// contents, so an upload that stopped halfway can simply be sent again, with the same photos or other ones. The visit's
// row in the database says which photos count.
type Database = ReturnType<typeof createSupabaseTrustedServerClient>;
export type FixSet = 'before' | 'after';
type Evidence = { slot: number; mime_type: string; size_bytes: number; sha256: string };
type Visit = { id: string; round: number; status: string; before_evidence: Evidence[] | null; after_evidence: Evidence[] | null };
type Uploaded = { bytes: Buffer; mimeType: string; hash: string };

export const fixSet = (value: unknown): FixSet => { if (value !== 'before' && value !== 'after') throw new JourneyError('NOT_FOUND'); return value; };
const path = (visit: string, set: FixSet, hash: string) => `care-fix/${visit}/${set}/${hash}`;

async function visits(db: Database, id: string): Promise<Visit[]> {
  const { data, error } = await db.from('care_work_problems').select('id,round,status,before_evidence,after_evidence').eq('journey_id', id).order('round');
  if (error) throw new JourneyError('UNAVAILABLE');
  return data;
}
/** How many photos each visit has. The customer sees a visit's photos once it is over, as with the job itself. */
export async function fixVisits(db: Database, id: string, customer = false) {
  return (await visits(db, id)).filter(visit => (visit.before_evidence || visit.after_evidence) && !(customer && visit.status !== 'closed'))
    .map(visit => ({ round: visit.round, before: visit.before_evidence?.length ?? 0, after: visit.after_evidence?.length ?? 0 }));
}
async function readPhoto(db: Database, visit: string, set: FixSet, photo: Evidence) {
  const { data, error } = await db.storage.from('private-media').download(path(visit, set, photo.sha256));
  if (error || !data) throw new JourneyError('UNAVAILABLE');
  const bytes = Buffer.from(await data.arrayBuffer());
  if (bytes.length !== photo.size_bytes || createHash('sha256').update(bytes).digest('hex') !== photo.sha256) throw new JourneyError('UNAVAILABLE');
  return { bytes, mime: photo.mime_type };
}
/** The caller has already checked that this person may open the job. */
export async function fixPhoto(db: Database, id: string, set: FixSet, round: string, slot: string, customer = false) {
  if (!/^[1-9]\d{0,3}$/.test(round) || !/^[1-3]$/.test(slot)) throw new JourneyError('NOT_FOUND');
  const visit = (await visits(db, id)).find(item => item.round === Number(round));
  const photo = visit && !(customer && visit.status !== 'closed') ? visit[`${set}_evidence`]?.find(item => item.slot === Number(slot)) : undefined;
  if (!visit || !photo) throw new JourneyError('NOT_FOUND');
  return readPhoto(db, visit.id, set, photo);
}
/** Saves the files first and records them last, so the visit never points at a photo that isn't there. */
export async function saveFixPhotos(db: Database, actor: string, id: string, set: FixSet, photos: Uploaded[]) {
  const ask = async (evidence?: Evidence[]) => {
    const { data, error } = await db.rpc('care_fix_photos', { p_actor: actor, p_id: id, p_set: set, ...(evidence ? { p_evidence: evidence } : {}) });
    if (error || typeof data !== 'string') throw new JourneyError(error?.code === 'P0001' ? error.message : 'UNAVAILABLE');
    return data;
  };
  const visit = await ask(), bucket = db.storage.from('private-media');
  // A file that is already there has the same contents. Reading every photo back below proves it.
  await Promise.all(photos.map(photo => bucket.upload(path(visit, set, photo.hash), photo.bytes, { contentType: photo.mimeType, upsert: false })));
  const evidence = photos.map((photo, index) => ({ slot: index + 1, mime_type: photo.mimeType, size_bytes: photo.bytes.length, sha256: photo.hash }));
  await ask(await verifyCompletionEvidence(evidence, (slot: number) => readPhoto(db, visit, set, evidence[slot - 1])));
}
