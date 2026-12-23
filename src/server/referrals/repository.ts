import 'server-only';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createReferralHandlers, referralFault } from './http.mjs';
import { referralsOn } from './settings.mjs';

export const referralApi = createReferralHandlers({
  enabled: () => featureEnabled('CARE') && referralsOn(),
  load: async (create: boolean) => {
    const session = await createSupabaseServerClient();
    const auth = await session.auth.getUser();
    if (auth.error || !auth.data.user) throw referralFault('UNAUTHENTICATED');
    const { data, error } = await createSupabaseTrustedServerClient().rpc('care_referral_overview', { p_user: auth.data.user.id, p_create: create });
    if (error) throw referralFault(error.code === 'P0001' ? error.message : 'REFERRALS_UNAVAILABLE');
    return data;
  },
});
