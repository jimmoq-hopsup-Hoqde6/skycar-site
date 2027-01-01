import 'server-only';
import { customerRewardOn, packOn, type PostalAddress } from '@/domain/goals/pack.mjs';
import { requireStaffStep } from '@/server/auth/staff-step';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { API_ROUTE_TEMPLATES } from '@/server/http/api-boundary.mjs';
import { createPackHandlers, packFault } from './pack-http.mjs';

// The database checks the role for every call, and a technician or customer can only reach their own.
async function call(name: string, args: Record<string, unknown> = {}, expectedAccount?: string) {
  if (!featureEnabled('CARE')) throw packFault('UNAVAILABLE');
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) throw packFault('UNAUTHENTICATED');
  if (!['technician_pack', 'customer_reward'].includes(name)) await requireStaffStep(session);
  const account = auth.data.user.id;
  if (expectedAccount !== undefined && account !== expectedAccount) throw packFault('FORBIDDEN');
  const { data, error } = await createSupabaseTrustedServerClient().rpc(name, { p_actor: account, ...args });
  if (error) throw packFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return data;
}

export const packApi = createPackHandlers({
  on: () => packOn(process.env),
  ask: (account: string, address: PostalAddress) => call('technician_pack', { p_address: address }, account),
  list: () => call('technician_pack_list'),
  sent: (expert: string, askedAt: string) => call('technician_pack_sent', { p_expert: expert, p_asked_at: askedAt }),
});

export const customerRewardApi = createPackHandlers({
  own: API_ROUTE_TEMPLATES.garageGoals, staff: API_ROUTE_TEMPLATES.operationsCustomerRewards,
  on: () => customerRewardOn(process.env), gifts: 2,
  ask: (account: string, address: PostalAddress, gift: number) => call('customer_reward', { p_address: address, p_gift: gift }, account),
  list: () => call('customer_reward_list'),
  sent: (person: string, askedAt: string) => call('customer_reward_sent', { p_person: person, p_asked_at: askedAt }),
});
