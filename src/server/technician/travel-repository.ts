import 'server-only';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { featureEnabled } from '@/server/env';
import { readKm } from '@/domain/technician/travel.mjs';
import { travelFault } from './travel-http.mjs';

type Change = { base_postcode: string; travel_km: number } | { location: { lat: number; lng: number } | null };

async function run(change: Change | null, expectedAccount?: string) {
  if (!featureEnabled('CARE')) throw travelFault('UNAVAILABLE');
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) throw travelFault('UNAUTHENTICATED');
  const actor = auth.data.user.id;
  if (expectedAccount !== undefined && actor !== expectedAccount) throw travelFault('FORBIDDEN');
  // The database checks the technician role and link, and only ever touches that technician's own record.
  const db = createSupabaseTrustedServerClient();
  const result = change && 'location' in change
    ? await db.rpc('care_technician_location', { p_actor: actor, p_lat: change.location?.lat ?? null, p_lng: change.location?.lng ?? null })
    : await db.rpc('care_technician_travel', { p_actor: actor, p_base: change?.base_postcode ?? null, p_km: change?.travel_km ?? null });
  if (result.error) throw travelFault(result.error.code === 'P0001' ? result.error.message : 'UNAVAILABLE');
  return { account: actor, data: result.data };
}

export const readTechnicianTravel = () => run(null);
export const saveTechnicianTravel = (change: Change, account: string) => run(change, account);

/** Kilometres from where this technician starts now to each postcode, for their own pages. An extra: empty when it can't be read. */
export async function ownDistances(db: ReturnType<typeof createSupabaseTrustedServerClient>, expert: string, postcodes: string[]) {
  const wanted = [...new Set(postcodes.filter(Boolean))];
  const result = wanted.length ? await db.rpc('care_technician_job_distances', { p_expert: expert, p_postcodes: wanted }) : null;
  const rows: { postcode: string; km: unknown }[] = !result?.error && Array.isArray(result?.data) ? result.data : [];
  return (postcode: string) => readKm(rows.find(row => row.postcode === postcode)?.km);
}

/** Deletes shared locations older than 12 hours. They already stopped counting, so a failed run only waits for the next. */
export async function forgetOldLocations(db: ReturnType<typeof createSupabaseTrustedServerClient>) {
  const { error } = await db.rpc('care_forget_old_locations');
  if (error) console.error(JSON.stringify({ event: 'old_locations_not_deleted' }));
}

/** For customers: kilometres from each technician's usual postcode, never from their location. An extra: empty when it can't be read. */
export async function technicianDistances(db: ReturnType<typeof createSupabaseTrustedServerClient>, experts: string[], postcodes: string[]) {
  const wanted = [...new Set(postcodes.filter(Boolean))];
  const result = experts.length && wanted.length ? await db.rpc('care_technician_distances', { p_experts: [...new Set(experts)], p_postcodes: wanted }) : null;
  const rows: { expert_id: string; postcode: string; km: unknown }[] = !result?.error && Array.isArray(result?.data) ? result.data : [];
  return (expert: string, postcode: string) => readKm(rows.find(row => row.expert_id === expert && row.postcode === postcode)?.km);
}
