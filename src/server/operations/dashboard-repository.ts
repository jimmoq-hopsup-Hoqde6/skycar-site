import 'server-only';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createDashboardHandler, dashboardFault } from './dashboard-http.mjs';

export const dashboard = createDashboardHandler({
  // The database checks the staff role on every read.
  read: async (period: string) => {
    if (!featureEnabled('CARE')) throw dashboardFault('UNAVAILABLE');
    const auth = await (await createSupabaseServerClient()).auth.getUser();
    if (auth.error || !auth.data.user) throw dashboardFault('UNAUTHENTICATED');
    const { data, error } = await createSupabaseTrustedServerClient().rpc('care_owner_dashboard', { p_actor: auth.data.user.id, p_period: period });
    if (error) throw dashboardFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
    return data;
  },
  practice: () => !process.env.STRIPE_SECRET_KEY?.startsWith('sk_live_'),
});
