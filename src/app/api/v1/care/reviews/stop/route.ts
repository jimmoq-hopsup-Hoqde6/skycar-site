import { verifyStopKey } from '@/server/care/google-reviews.mjs';
import { commandBody, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { requireSupabaseSecretConfig } from '@/server/env';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';

/** "Don't email me about reviews", from the link in that email. Needs no sign-in, and works while the emails are off. */
export async function POST(request: Request) {
  return journeyBoundary(async () => {
    const { booking, key, ...rest } = await commandBody(request);
    if (Object.keys(rest).length || !verifyStopKey(requireSupabaseSecretConfig().secretKey, booking, key)) throw new JourneyError('NOT_FOUND');
    const { error } = await createSupabaseTrustedServerClient().rpc('care_google_review_mark', { p_journey: booking, p_mark: 'stopped' });
    if (error) throw new JourneyError('UNAVAILABLE');
    return journeyJson({ stopped: true });
  });
}
