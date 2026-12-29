import { verifyGuestCookie } from '@/server/care/journey/access.mjs';
import { identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { NO_REPLIES, repliesFor } from '@/server/care/replies';
import { featureEnabled, requireSupabaseSecretConfig } from '@/server/env';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';

export const runtime = 'nodejs';

// The same question for a request sent without an account. The cookie that opens it is only sent to addresses under the request's own.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return journeyBoundary(async () => {
    const id = identifier((await params).id);
    if (!featureEnabled('CARE')) return journeyJson(NO_REPLIES);
    const db = createSupabaseTrustedServerClient();
    const { data, error } = await db.from('care_guest_requests').select('id,idempotency_key,created_at').eq('id', id).maybeSingle();
    if (error) throw new JourneyError('UNAVAILABLE');
    if (!data || !verifyGuestCookie(request.headers.get('cookie'), requireSupabaseSecretConfig().secretKey, id, data.idempotency_key)) throw new JourneyError('NOT_FOUND');
    return journeyJson(await repliesFor(db, [{ id: data.id, created_at: data.created_at }], false));
  });
}
