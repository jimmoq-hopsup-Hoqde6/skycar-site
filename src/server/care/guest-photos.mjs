import { createHash } from 'node:crypto';
import { GuestError } from '../../domain/care/guest.mjs';

export const PHOTO_MAX_BYTES = 900_000;
/** For a job that isn't a car (docs/OTHER_JOBS.md). The phone keeps all photos together under one upload's size. */
export const MAX_OTHER_PHOTOS = 10;
export async function readGuestPhotos(files, limit = 3) {
  if (files.length > limit) throw new GuestError('VALIDATION_FAILED');
  return Promise.all(files.map(async file => {
    if (!(file instanceof File) || file.size < 128 || file.size > PHOTO_MAX_BYTES) throw new GuestError('VALIDATION_FAILED');
    const bytes = Buffer.from(await file.arrayBuffer());
    const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const png = bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const webp = bytes.subarray(0,4).toString() === 'RIFF' && bytes.subarray(8,12).toString() === 'WEBP';
    if (!((jpeg && file.type === 'image/jpeg') || (png && file.type === 'image/png') || (webp && file.type === 'image/webp'))) throw new GuestError('VALIDATION_FAILED');
    return {bytes, mimeType:file.type, hash:createHash('sha256').update(bytes).digest('hex')};
  }));
}

// Attachments have three immutable slots beneath a server-generated request ID.
// There are no public URLs or guest reads; trusted operations can review them.
async function immutableUpload(bucket, path, photo) {
  const result = await bucket.upload(path, photo.bytes, {contentType:photo.mimeType,upsert:false});
  if (!result.error) return;
  const existing = await bucket.download(path);
  if (existing.error || !existing.data) throw new GuestError('UNAVAILABLE');
  const hash = createHash('sha256').update(Buffer.from(await existing.data.arrayBuffer())).digest('hex');
  if (hash !== photo.hash) throw new GuestError('IDEMPOTENCY_CONFLICT');
}
// The manifest is a pure function of the validated photos, so its hash can be
// computed from an incoming body without touching Storage. The DB marker keeps
// this hash; an identical replay is recognised before any Storage call.
export function manifestBytes(photos) {
  return Buffer.from(JSON.stringify(photos.map((photo,index) => ({slot:index+1,mime_type:photo.mimeType,size_bytes:photo.bytes.length,sha256:photo.hash,...(photo.repair ? {repair:photo.repair} : {})}))));
}
export function manifestDigest(photos) {
  return {count:photos.length,manifestSha256:createHash('sha256').update(manifestBytes(photos)).digest('hex')};
}
export async function storeCarePhotos(bucket, prefix, photos) {
  if (!photos.length) return null;
  const bytes = manifestBytes(photos);
  // Write-once manifest binds order, count and content across partial retries.
  await immutableUpload(bucket,`${prefix}/manifest.json`,{bytes,mimeType:'application/json',hash:createHash('sha256').update(bytes).digest('hex')});
  for (const [index, photo] of photos.entries()) {
    await immutableUpload(bucket,`${prefix}/photo-${index + 1}`,photo);
  }
  return manifestDigest(photos);
}

// Read-only check that a complete, identical set already sits in Storage (manifest
// and every slot). Used only to heal a missing marker, never to write anything.
export async function verifyStoredCarePhotos(bucket, prefix, photos) {
  if (!photos.length) return null;
  const expected = manifestDigest(photos);
  const hashOf = async path => {
    const result = await bucket.download(path);
    if (result.error || !result.data) return null;
    return createHash('sha256').update(Buffer.from(await result.data.arrayBuffer())).digest('hex');
  };
  if (await hashOf(`${prefix}/manifest.json`) !== expected.manifestSha256) return null;
  for (const [index, photo] of photos.entries()) if (await hashOf(`${prefix}/photo-${index + 1}`) !== photo.hash) return null;
  return expected;
}

export async function storeGuestPhotos(bucket,requestId,photos) {return storeCarePhotos(bucket,`guest-requests/${requestId}`,photos);}
