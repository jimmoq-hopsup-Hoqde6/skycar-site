/**
 * A request of the signed-in customer: sent from their Garage, or sent without an account and added to it later.
 * `guest` is the row of a request that was sent without an account. Resolves to null when it isn't theirs.
 * @param {import('@supabase/supabase-js').SupabaseClient} db
 * @param {string} userId
 * @param {string} id
 * @param {{ id: string, created_at: string } | null} guest
 * @returns {Promise<{ id: string, created_at: string } | null>}
 */
export async function ownRequest(db, userId, id, guest) {
  const { data, error } = guest
    ? await db.from('care_guest_owners').select('request_id').eq('request_id', id).eq('user_id', userId).eq('mine', true).maybeSingle()
    : await db.from('care_requests').select('id,created_at').eq('id', id).eq('customer_id', userId).maybeSingle();
  if (error) throw Object.assign(new Error('UNAVAILABLE'), { code: 'UNAVAILABLE' });
  return data && (guest ?? data);
}
