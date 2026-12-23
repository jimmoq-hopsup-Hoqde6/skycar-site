import 'server-only';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { featureEnabled } from '@/server/env';
import { jobTypesFault } from './job-types-http.mjs';

async function run(types: string[] | null, expectedAccount?: string) {
  if (!featureEnabled('CARE')) throw jobTypesFault('UNAVAILABLE');
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) throw jobTypesFault('UNAUTHENTICATED');
  const actor = auth.data.user.id;
  if (expectedAccount !== undefined && actor !== expectedAccount) throw jobTypesFault('FORBIDDEN');
  // The database checks the technician role and link, and only ever touches that technician's own record.
  const result = await createSupabaseTrustedServerClient().rpc('care_technician_job_types', { p_actor: actor, p_types: types });
  if (result.error) throw jobTypesFault(result.error.code === 'P0001' ? result.error.message : 'UNAVAILABLE');
  return { account: actor, data: result.data };
}

export const readTechnicianJobTypes = () => run(null);
export const saveTechnicianJobTypes = (types: string[], account: string) => run(types, account);
