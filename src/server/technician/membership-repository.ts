import 'server-only';
import { requireStaffStep } from '@/server/auth/staff-step';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createMembershipHandlers, membershipFault } from './membership-http.mjs';

const STAFF_CALLS = new Set(['care_list_memberships', 'care_decide_membership']);
// The database checks the role for every call, and a technician can only reach their own membership.
async function call(name: string, args: Record<string, unknown> = {}, expectedAccount?: string) {
  if (!featureEnabled('CARE')) throw membershipFault('UNAVAILABLE');
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) throw membershipFault('UNAUTHENTICATED');
  if (STAFF_CALLS.has(name)) await requireStaffStep(session);
  const account = auth.data.user.id;
  if (expectedAccount !== undefined && account !== expectedAccount) throw membershipFault('FORBIDDEN');
  const { data, error } = await createSupabaseTrustedServerClient().rpc(name, { p_actor: account, ...args });
  if (error) throw membershipFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return { account, data };
}

export const membershipApi = createMembershipHandlers({
  read: () => call('care_technician_membership'),
  change: (action: string, account: string) => call('care_technician_membership', { p_action: action }, account),
  list: async () => (await call('care_list_memberships')).data,
  decide: (expert: string, decision: string) => call('care_decide_membership', { p_expert: expert, p_decision: decision }),
});
