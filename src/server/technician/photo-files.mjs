// Technicians' profile photos in private storage. Only the server reads or writes them.
export const technicianPhotoPath = (user, id) => `technician-photos/${user}/${id}.jpg`;
const bucket = db => db.storage.from('private-media');

/** The file's bytes, or null if it can't be read. */
export async function technicianPhotoFile(db, user, id) {
  const { data, error } = await bucket(db).download(technicianPhotoPath(user, id));
  return error || !data ? null : Buffer.from(await data.arrayBuffer());
}
export async function storeTechnicianPhoto(db, user, id, bytes) {
  const { error } = await bucket(db).upload(technicianPhotoPath(user, id), bytes, { contentType: 'image/jpeg', upsert: false });
  return !error;
}
/** Best effort: a file left behind is private and no longer used. */
export async function removeTechnicianPhoto(db, user, id) {
  if (!id) return;
  const { error } = await bucket(db).remove([technicianPhotoPath(user, id)]);
  if (error) console.error(JSON.stringify({ event: 'technician_photo_not_removed' }));
}
export const photoResponse = bytes => new Response(bytes, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff' } });
