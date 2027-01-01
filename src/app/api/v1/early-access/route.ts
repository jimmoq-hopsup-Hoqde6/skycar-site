import { requireSupabaseSecretConfig } from "@/server/env";
import { createEarlyAccessHandler, rewardsTeaserOn } from "@/server/rewards/early-access-http.mjs";
import { createSupabaseTrustedServerClient } from "@/server/supabase/server";

export const dynamic = "force-dynamic";
export const POST = createEarlyAccessHandler({
  on: () => rewardsTeaserOn(process.env),
  db: createSupabaseTrustedServerClient,
  secret: () => requireSupabaseSecretConfig().secretKey,
});
