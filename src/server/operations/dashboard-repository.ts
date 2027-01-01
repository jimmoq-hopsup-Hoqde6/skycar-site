import 'server-only';
import { requireStaffStep } from '@/server/auth/staff-step';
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
    const reserves = await db.rpc('care_reserves_total');
    if (reserves.error) throw dashboardFault('UNAVAILABLE');
    const later = await db.rpc('care_pay_later_figures', { p_actor: auth.data.user.id, p_period: period });
    if (later.error) throw dashboardFault('UNAVAILABLE');
    return { ...data, money: { ...data.money, ...later.data, reserves_cents: reserves.data } };
  },
  practice: () => !process.env.STRIPE_SECRET_KEY?.startsWith('sk_live_'),
});
