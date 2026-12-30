import { verifyGuestCookie } from '@/server/care/journey/access.mjs';
import { identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { NO_REPLIES, repliesFor } from '@/server/care/replies';
import { featureEnabled, requireSupabaseSecretConfig } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';

export const runtime = 'nodejs';

/** A Garage booking sent from this phone belongs to the account that sent it. Someone without a session costs nothing here. */
async function ownRequest(request: Request, db: ReturnType<typeof createSupabaseTrustedServerClient>, id: string) {
  if (!/(^|;\s*)sb-/.test(request.headers.get('cookie') ?? '')) return null;
  const { data: session, error } = await (await createSupabaseServerClient()).auth.getUser();
  if (error && (!error.status || error.status >= 500)) throw new JourneyError('UNAVAILABLE');
  if (!session.user) return null;
  const own = await db.from('care_requests').select('id,created_at').eq('id', id).eq('customer_id', session.user.id).maybeSingle();
  if (own.error) throw new JourneyError('UNAVAILABLE');
  return own.data;
}

// The same question for one request this phone sent. Without an account, the cookie that opens it is only sent to addresses under the request's own.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return journeyBoundary(async () => {
    const id = identifier((await params).id);
    if (!featureEnabled('CARE')) return journeyJson(NO_REPLIES);
    const db = createSupabaseTrustedServerClient();
    const { data, error } = await db.from('care_guest_requests').select('id,idempotency_key,created_at').eq('id', id).maybeSingle();
    if (error) throw new JourneyError('UNAVAILABLE');
    const sent = data ? verifyGuestCookie(request.headers.get('cookie'), requireSupabaseSecretConfig().secretKey, id, data.idempotency_key) ? data : null
      : await ownRequest(request, db, id);
    if (!sent) throw new JourneyError('NOT_FOUND');
    return journeyJson(await repliesFor(db, [{ id: sent.id, created_at: sent.created_at }], false));
  });
}
