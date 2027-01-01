import 'server-only';
import { rushOn } from '@/domain/care/needed.mjs';
import { levelsOn, livePerks } from '@/domain/technician/levels.mjs';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createLevelsHandler, levelsFault } from './levels-http.mjs';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;

export const levelHandler = createLevelsHandler(async () => {
  if (!featureEnabled('CARE') || !levelsOn(process.env)) throw levelsFault('NOT_FOUND');
  const { data: auth, error: signedOut } = await (await createSupabaseServerClient()).auth.getUser();
  if (signedOut || !auth.user) throw levelsFault('UNAUTHENTICATED');
  // The database checks the technician role and link.
  const { data, error } = await createSupabaseTrustedServerClient().rpc('care_technician_own_level', { p_actor: auth.user.id });
  if (error) throw levelsFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return { account: auth.user.id, data: { ...data, perks: livePerks(process.env, rushOn(process.env)) } };
});

/** The level of each technician a customer can choose from. An extra: without it, prices show as usual. */
export async function technicianLevels(db: Db, experts: string[]) {
  if (!levelsOn(process.env) || !experts.length) return new Map<string, number>();
  const { data, error } = await db.rpc('care_technician_levels', { p_experts: [...new Set(experts)] });
  if (error) console.error(JSON.stringify({ event: 'technician_levels_not_read' }));
  return new Map<string, number>(error ? [] : ((data ?? []) as { expert_id: string; level: number }[]).map(row => [row.expert_id, row.level]));
}
