import 'server-only';
import { packOn, type PostalAddress } from '@/domain/goals/pack.mjs';
import { requireStaffStep } from '@/server/auth/staff-step';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createPackHandlers, packFault } from './pack-http.mjs';

// The database checks the role for every call, and a technician can only reach their own pack.
async function call(name: string, args: Record<string, unknown> = {}, expectedAccount?: string) {
  if (!featureEnabled('CARE')) throw packFault('UNAVAILABLE');
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) throw packFault('UNAUTHENTICATED');
  if (name !== 'technician_pack') await requireStaffStep(session);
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
