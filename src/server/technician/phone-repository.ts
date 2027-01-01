import 'server-only';
import { technicianPhoneMode, textSender } from '@/server/auth/sign-in-code.mjs';
import { requireStaffStep } from '@/server/auth/staff-step';
import { featureEnabled, requireSupabaseSecretConfig } from '@/server/env';
import { ApiFault } from '@/server/http/api-boundary.mjs';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createPhoneHandlers } from './phone-http.mjs';

async function signedIn() {
  const session = await createSupabaseServerClient();
  const { data, error } = await session.auth.getUser();
  if (error || !data.user) throw new ApiFault('UNAUTHENTICATED', 401, 'Sign in to continue.');
  return { session, actor: data.user.id };
}

export const phoneApi = createPhoneHandlers({
  // The database checks that this is a technician or an applicant.
  person: async () => {
    if (!featureEnabled('CARE') && !featureEnabled('ACCOUNTS')) throw new ApiFault('ACCOUNTS_CLOSED', 403, 'Technician applications aren’t open yet.');
    return (await signedIn()).actor;
  },
  staff: async () => { const { session, actor } = await signedIn(); await requireStaffStep(session); return actor; },
  db: createSupabaseTrustedServerClient, secret: () => requireSupabaseSecretConfig().secretKey, mode: () => technicianPhoneMode(), send: textSender(),
});
