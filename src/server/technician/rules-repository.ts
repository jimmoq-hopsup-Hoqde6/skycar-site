import 'server-only';
import { rulesText, TECHNICIAN_RULES } from '@/domain/technician/rules.mjs';
import { requireStaffStep } from '@/server/auth/staff-step';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createRulesHandlers, rulesFault } from './rules-http.mjs';

const version = { p_version: TECHNICIAN_RULES.version };
export const agreement = { ...version, p_wording: rulesText() };

async function call(name: string, args: Record<string, string>, expectedAccount?: string) {
  if (!featureEnabled('CARE')) throw rulesFault('UNAVAILABLE');
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) throw rulesFault('UNAUTHENTICATED');
  if (name === 'care_technician_rules_list') await requireStaffStep(session);
  const account = auth.data.user.id;
  if (expectedAccount !== undefined && account !== expectedAccount) throw rulesFault('FORBIDDEN');
  const { data, error } = await createSupabaseTrustedServerClient().rpc(name, { p_actor: account, ...args });
  if (error) throw rulesFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return { account, data };
}

export const rulesApi = createRulesHandlers({
  read: () => call('care_technician_rules_own', version),
  agree: (account: string) => call('care_technician_rules_agree', agreement, account),
  list: async () => (await call('care_technician_rules_list', version)).data,
});
