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
    if (jobs.error) throw new JourneyError('UNAVAILABLE');
    return journeyJson(await repliesFor(db, jobs.data, true));
  });
}
