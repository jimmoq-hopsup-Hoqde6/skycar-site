import { journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { NO_REPLIES, repliesFor } from '@/server/care/replies';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';

export const runtime = 'nodejs';
const LATEST = 20;

// Have technicians answered a signed-in customer? Every open customer page may ask, so someone without an account costs nothing.
export async function GET(request: Request) {
  return journeyBoundary(async () => {
    if (!featureEnabled('CARE') || !/(^|;\s*)sb-/.test(request.headers.get('cookie') ?? '')) return journeyJson(NO_REPLIES);
    const { data, error } = await (await createSupabaseServerClient()).auth.getUser();
    if (error && (!error.status || error.status >= 500)) throw new JourneyError('UNAVAILABLE');
    if (!data.user) return journeyJson(NO_REPLIES);
    const db = createSupabaseTrustedServerClient();
    const jobs = await db.from('care_requests').select('id,created_at').eq('customer_id', data.user.id).order('created_at', { ascending: false }).limit(LATEST);
    // Bookings sent without an account that are now in their Garage.
    const added = await db.from('care_guest_owners').select('care_guest_requests(id,created_at)').eq('user_id', data.user.id).eq('mine', true).order('decided_at', { ascending: false }).limit(LATEST);
    if (jobs.error || added.error) throw new JourneyError('UNAVAILABLE');
    const guests = added.data.flatMap(row => row.care_guest_requests as unknown as { id: string; created_at: string });
    const latest = [...jobs.data, ...guests].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, LATEST);
    return journeyJson(await repliesFor(db, latest, true));
  });
}
