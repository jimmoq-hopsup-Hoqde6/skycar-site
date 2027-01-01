import 'server-only';
import { customerRewardOn, packOn } from '@/domain/goals/pack.mjs';
import { featureEnabled } from '@/server/env';
import { referralsOn } from '@/server/referrals/settings.mjs';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createGoalsHandlers, goalsFault } from './goals-http.mjs';

// The database checks the role and counts for this person only.
export const goalsApi = createGoalsHandlers(async (side: 'customer' | 'technician') => {
  if (!featureEnabled('CARE')) throw goalsFault('UNAVAILABLE');
  const { data: auth, error: signedOut } = await (await createSupabaseServerClient()).auth.getUser();
  if (signedOut || !auth.user) throw goalsFault('UNAUTHENTICATED');
  const trusted = createSupabaseTrustedServerClient(), p_actor = auth.user.id;
  const [goals, pack] = await Promise.all([trusted.rpc(`goals_${side}`, { p_actor }), side === 'technician' ? packOn(process.env) ? trusted.rpc('technician_pack', { p_actor }) : null : customerRewardOn(process.env) ? trusted.rpc('customer_reward', { p_actor }) : null]);
  const error = goals.error ?? pack?.error;
  if (error) throw goalsFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return { account: p_actor, data: goals.data, pack: pack?.data?.bonus ? { ...pack.data, bonus: { ...pack.data.bonus, invite: referralsOn() }, friends_gift: { ...pack.data.friends_gift, invite: referralsOn() } } : pack?.data };
});
