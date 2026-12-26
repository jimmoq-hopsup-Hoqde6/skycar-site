import 'server-only';
import { reserveOn } from '@/domain/technician/reserve.mjs';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createReserveHandlers, reserveFault } from './reserve-http.mjs';

// The database checks the role for every call, and a technician can only reach their own reserve.
async function call(name: string, args: Record<string, unknown> = {}, expectedAccount?: string) {
  if (!featureEnabled('CARE')) throw reserveFault('UNAVAILABLE');
  const auth = await (await createSupabaseServerClient()).auth.getUser();
  if (auth.error || !auth.data.user) throw reserveFault('UNAUTHENTICATED');
  const account = auth.data.user.id;
  if (expectedAccount !== undefined && account !== expectedAccount) throw reserveFault('FORBIDDEN');
  const { data, error } = await createSupabaseTrustedServerClient().rpc(name, { p_actor: account, ...args });
  if (error) throw reserveFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return { account, data };
}

type Move = { id: string; expert_id: string; kind: string; amount_cents: number; journey_id: string | null; note: string };

export const reserveApi = createReserveHandlers({
  on: () => reserveOn(process.env),
  read: () => call('care_technician_reserve'),
  agree: (account: string) => call('care_technician_reserve', { p_agree: true }, account),
  list: async () => (await call('care_list_reserves')).data,
  move: (input: Move) => call('care_reserve_move', { p_id: input.id, p_expert: input.expert_id, p_kind: input.kind, p_amount_cents: input.amount_cents, p_journey: input.journey_id, p_note: input.note }),
});
