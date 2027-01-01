import 'server-only';
import { requireStaffStep } from '@/server/auth/staff-step';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createPauseHandlers, pauseFault } from './technician-pauses-http.mjs';

async function call(name: string, args: Record<string, string | boolean | null> = {}, staff = true) {
  if (!featureEnabled('CARE')) throw pauseFault('UNAVAILABLE');
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) throw pauseFault('UNAUTHENTICATED');
  if (staff) await requireStaffStep(session);
  const account = auth.data.user.id;
  const { data, error } = await createSupabaseTrustedServerClient().rpc(name, { p_actor: account, ...args });
  if (error) throw pauseFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return { account, data };
}

export const technicianPauses = createPauseHandlers({
  list: async () => (await call('care_technician_pause_list')).data,
  set: async (command: { expert_id: string; paused: boolean; reason: string | null }) =>
    (await call('care_technician_pause_set', { p_expert: command.expert_id, p_paused: command.paused, p_reason: command.reason })).data,
  own: () => call('care_technician_pause_own', {}, false),
});
