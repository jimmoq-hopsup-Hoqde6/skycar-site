import { headers } from 'next/headers';
import { GuestError } from '@/domain/care/guest.mjs';
import { guestCookie } from '@/server/care/journey/access.mjs';
import { findGarageIntake, garageCustomer } from '@/server/care/garage-intake.mjs';
import { guestStatusHandler } from '@/server/care/guest-http.mjs';
import { findGuestIntake } from '@/server/care/guest-intake.mjs';
import { featureEnabled, getPublicEnvironment, requireSupabaseSecretConfig } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';

export const runtime = 'nodejs';
// "Did my request arrive?" for a phone that lost the answer. The key is a random code only that phone has.
export const POST = guestStatusHandler({
  enabled: () => featureEnabled('CARE'),
  receiptHeaders: (key: string, receipt: { id: string }) => ({ 'Set-Cookie': guestCookie(requireSupabaseSecretConfig().secretKey, receipt.id, key, getPublicEnvironment() !== 'demo') }),
  find: async (key: string, photos: number) => {
    try { requireSupabaseSecretConfig(); } catch { throw new GuestError('CONFIGURATION_UNAVAILABLE'); }
    return findGuestIntake({ client: createSupabaseTrustedServerClient(), key, photos });
  },
  // When the customer needs it is saved right after the request itself (docs/RUSH_SERVICE.md).
  complete: async (id: string) => Boolean((await createSupabaseTrustedServerClient().from('care_request_days').select('request_id').eq('request_id', id).maybeSingle()).data),
  // A booking for a Garage car belongs to the signed-in customer. Someone without a session costs nothing here.
  findAccount: async (key: string, photos: number) => {
    if (!/(^|;\s*)sb-/.test((await headers()).get('cookie') ?? '')) return null;
    let actor;
    try { actor = await garageCustomer(await createSupabaseServerClient()); }
    catch (error) { if (error instanceof GuestError && ['UNAUTHENTICATED', 'FORBIDDEN'].includes(error.code)) return null; throw error; }
    return findGarageIntake({ client: createSupabaseTrustedServerClient(), actor, key, photos });
  },
});
