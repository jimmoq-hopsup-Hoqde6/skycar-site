import { GuestError } from '@/domain/care/guest.mjs';
import { guestCookie } from '@/server/care/journey/access.mjs';
import { guestStatusHandler } from '@/server/care/guest-http.mjs';
import { findGuestIntake } from '@/server/care/guest-intake.mjs';
import { featureEnabled, getPublicEnvironment, requireSupabaseSecretConfig } from '@/server/env';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';

export const runtime = 'nodejs';
// "Did my request arrive?" for a phone that lost the answer. The key is a random code only that phone has.
export const POST = guestStatusHandler({
  enabled: () => featureEnabled('CARE'),
  receiptHeaders: (key: string, receipt: { id: string }) => ({ 'Set-Cookie': guestCookie(requireSupabaseSecretConfig().secretKey, receipt.id, key, getPublicEnvironment() !== 'demo') }),
  find: async (key: string, photos: number) => {
    try { requireSupabaseSecretConfig(); } catch { throw new GuestError('CONFIGURATION_UNAVAILABLE'); }
    return findGuestIntake({ client: createSupabaseTrustedServerClient(), key, photos });
  },
});
