import 'server-only';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { featureEnabled } from '@/server/env';
import { readKm } from '@/domain/technician/travel.mjs';
import { travelFault } from './travel-http.mjs';

type Travel = { base_postcode: string; travel_km: number };

async function run(travel: Travel | null, expectedAccount?: string) {
  if (!featureEnabled('CARE')) throw travelFault('UNAVAILABLE');
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) throw travelFault('UNAUTHENTICATED');
  const actor = auth.data.user.id;
  if (expectedAccount !== undefined && actor !== expectedAccount) throw travelFault('FORBIDDEN');
  // The database checks the technician role and link, and only ever touches that technician's own record.
  const result = await createSupabaseTrustedServerClient().rpc('care_technician_travel', { p_actor: actor, p_base: travel?.base_postcode ?? null, p_km: travel?.travel_km ?? null });
  if (result.error) throw travelFault(result.error.code === 'P0001' ? result.error.message : 'UNAVAILABLE');
  return { account: actor, data: result.data };
}

export const readTechnicianTravel = () => run(null);
export const saveTechnicianTravel = (travel: Travel, account: string) => run(travel, account);

/** Kilometres from each technician to each postcode. An extra: empty when it can't be read. */
export async function technicianDistances(db: ReturnType<typeof createSupabaseTrustedServerClient>, experts: string[], postcodes: string[]) {
  const wanted = [...new Set(postcodes.filter(Boolean))];
  const result = experts.length && wanted.length ? await db.rpc('care_technician_distances', { p_experts: [...new Set(experts)], p_postcodes: wanted }) : null;
  const rows: { expert_id: string; postcode: string; km: unknown }[] = !result?.error && Array.isArray(result?.data) ? result.data : [];
  return (expert: string, postcode: string) => readKm(rows.find(row => row.expert_id === expert && row.postcode === postcode)?.km);
}
