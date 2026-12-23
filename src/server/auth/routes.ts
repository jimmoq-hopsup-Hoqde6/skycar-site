import { createAccountHandlers } from "@/server/auth/account-http.mjs";
import { createAuthHandlers } from "@/server/auth/http.mjs";
import { featureEnabled } from "@/server/env";
import { createSupabaseServerClient } from "@/server/supabase/server";

export const authApi = createAuthHandlers({ connect: createSupabaseServerClient });
export const accountApi = createAccountHandlers({
  connect: createSupabaseServerClient,
  enabled: () => featureEnabled("ACCOUNTS"),
});
