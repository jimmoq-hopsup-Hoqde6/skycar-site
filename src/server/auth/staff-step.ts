import "server-only";
import { featureEnabled } from "@/server/env";
import { ApiFault } from "@/server/http/api-boundary.mjs";
import { STAFF_STEP_MESSAGE } from "./two-step-http.mjs";
import type { createSupabaseServerClient } from "@/server/supabase/server";

type Session = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** True when staff must still enter their phone code. The level comes from the verified session, never from the browser. */
export async function staffStepMissing(session: Session) {
  if (!featureEnabled("STAFF_TWO_STEP")) return false;
  const { data, error } = await session.auth.getClaims();
  return Boolean(error) || data?.claims?.aal !== "aal2";
}

/** Call before anything only staff may read or change (docs/STAFF_SIGN_IN.md). */
export async function requireStaffStep(session: Session) {
  if (await staffStepMissing(session)) throw new ApiFault("TWO_STEP_REQUIRED", 403, STAFF_STEP_MESSAGE);
}
