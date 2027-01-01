import { technicianPhotoPath } from './photo-files.mjs';

/**
 * Removes the photo files and the sign-in of deleted technician accounts. Right after deleting, and every ten minutes for any that
 * didn't finish. The sign-in is "soft" deleted: Supabase scrambles the email and nobody can sign in, while the booking records that
 * point to it stay whole. Never throws: the account is already closed, and the next run tries again.
 * @param {any} db @param {string | null} [user]
 */
export async function finishClosedAccounts(db, user = null) {
  let done = 0;
  try {
    const { data, error } = await db.rpc('care_closed_technicians_due', { p_user: user });
    if (error) throw new Error('due');
    for (const row of data ?? []) {
      try {
        if (row.photos.length && (await db.storage.from('private-media').remove(row.photos.map(id => technicianPhotoPath(row.user_id, id)))).error) throw new Error('photos');
        const removed = await db.auth.admin.deleteUser(row.user_id, true);
        if (removed.error && removed.error.code !== 'user_not_found') throw new Error('sign-in');
        if ((await db.rpc('care_closed_technician_done', { p_user: row.user_id })).error) throw new Error('record');
        done += 1;
      } catch { console.error(JSON.stringify({ event: 'deleted_account_not_finished' })); }
    }
  } catch { console.error(JSON.stringify({ event: 'deleted_accounts_not_read' })); }
  return done;
}
