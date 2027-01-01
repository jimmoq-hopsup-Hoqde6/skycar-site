import { verifyGuestCookie } from '@/server/care/journey/access.mjs';
import { identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { ownRequest } from '@/server/care/own-request.mjs';
import { NO_REPLIES, repliesFor } from '@/server/care/replies';
import { featureEnabled, requireSupabaseSecretConfig } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';

export const runtime = 'nodejs';

/** Who is signed in on this phone. Someone without a session costs nothing here. */
async function signedIn(request: Request) {
  if (!/(^|;\s*)sb-/.test(request.headers.get('cookie') ?? '')) return null;
  const { data, error } = await (await createSupabaseServerClient()).auth.getUser();
  if (error && (!error.status || error.status >= 500)) throw new JourneyError('UNAVAILABLE');
  return data.user?.id ?? null;
}

// The same question for one request this phone sent. Without an account, the cookie that opens it is only sent to addresses under the request's own.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return journeyBoundary(async () => {
    const id = identifier((await params).id);
    if (!featureEnabled('CARE')) return journeyJson(NO_REPLIES);
    const db = createSupabaseTrustedServerClient();
    const { data, error } = await db.from('care_guest_requests').select('id,idempotency_key,created_at').eq('id', id).maybeSingle();
    if (error) throw new JourneyError('UNAVAILABLE');
    const thisBrowser = data && verifyGuestCookie(request.headers.get('cookie'), requireSupabaseSecretConfig().secretKey, id, data.idempotency_key);
    const user = thisBrowser ? null : await signedIn(request);
    const sent = thisBrowser ? data : user ? await ownRequest(db, user, id, data) : null;
    if (!sent) throw new JourneyError('NOT_FOUND');
    return journeyJson(await repliesFor(db, [{ id: sent.id, created_at: sent.created_at }], false));
  });
}
