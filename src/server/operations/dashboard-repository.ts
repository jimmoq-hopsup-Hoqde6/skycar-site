import 'server-only';
import { requireStaffStep } from '@/server/auth/staff-step';
import { rewardsTeaserOn } from '@/server/rewards/early-access-http.mjs';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createDashboardHandler, dashboardFault } from './dashboard-http.mjs';

export const dashboard = createDashboardHandler({
  // The database checks the staff role on every read.
  read: async (period: string) => {
    if (!featureEnabled('CARE')) throw dashboardFault('UNAVAILABLE');
    const session = await createSupabaseServerClient();
    const auth = await session.auth.getUser();
    if (auth.error || !auth.data.user) throw dashboardFault('UNAUTHENTICATED');
    await requireStaffStep(session);
    const db = createSupabaseTrustedServerClient();
    const { data, error } = await db.rpc('care_owner_dashboard', { p_actor: auth.data.user.id, p_period: period });
    if (error) throw dashboardFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
    const [reserves, instant] = await Promise.all([db.rpc('care_reserves_total'), db.rpc('care_instant_fees', { p_period: period })]);
    if (reserves.error || instant.error) throw dashboardFault('UNAVAILABLE');
    // Extra to the figures, so trouble with it never hides them.
    const early = rewardsTeaserOn(process.env) ? await db.rpc('early_access_total') : null;
    return { ...data, early_access: early && !early.error ? early.data : null, money: { ...data.money, reserves_cents: reserves.data, instant_fees_cents: instant.data } };
  },
  practice: () => !process.env.STRIPE_SECRET_KEY?.startsWith('sk_live_'),
});
