import "server-only";
import { getPublicEnvironment, requireSupabaseSecretConfig } from "@/server/env";
import { createSharedLimit } from "@/server/quoting/photo-check-limit";
import { createPhotoScanner, photoScanEnabled, photoScanHandlers } from "@/server/quoting/photo-scan-http";
import { createSupabaseTrustedServerClient } from "@/server/supabase/server";

const sharedLimit = createSharedLimit({ db: createSupabaseTrustedServerClient, secret: () => requireSupabaseSecretConfig().secretKey });

export const photoScanApi = photoScanHandlers({
  enabled: () => photoScanEnabled(),
  sealSecret: process.env.QUOTING_SERVICE_KEY || undefined,
  // The demo has no database, so only the limit in each server's memory applies there.
  take: async address => getPublicEnvironment() === "demo" ? "ok" : sharedLimit(address),
  scan: createPhotoScanner({
    serviceUrl: process.env.QUOTING_SERVICE_URL || undefined,
    serviceKey: process.env.QUOTING_SERVICE_KEY || undefined,
    environment: process.env.SKYCAR_ENV ?? "demo",
  }),
});
