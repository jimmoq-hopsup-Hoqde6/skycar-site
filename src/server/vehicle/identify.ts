import "server-only";
import { getPublicEnvironment, requireSupabaseSecretConfig } from "@/server/env";
import { createSharedLimit } from "@/server/quoting/photo-check-limit";
import { createSupabaseTrustedServerClient } from "@/server/supabase/server";
import { carScanMode, createPhotoReader, createPlateApiLookup, identifyHandlers } from "@/server/vehicle/identify-http";
import { VEHICLE_LOOKUPS } from "@/server/vehicle/lookup-limit";

const sharedLimit = createSharedLimit({ db: createSupabaseTrustedServerClient, secret: () => requireSupabaseSecretConfig().secretKey, count: VEHICLE_LOOKUPS });

export const identifyApi = identifyHandlers({
  enabled: () => carScanMode() === "on",
  // The demo has no database, so only the limit in each server's memory applies there.
  take: async address => getPublicEnvironment() === "demo" ? "ok" : sharedLimit(address),
  readPhoto: createPhotoReader({
    serviceUrl: process.env.QUOTING_SERVICE_URL || undefined,
    serviceKey: process.env.QUOTING_SERVICE_KEY || undefined,
    environment: process.env.SKYCAR_ENV ?? "demo",
  }),
  lookup: createPlateApiLookup({ key: process.env.PLATEAPI_KEY || undefined }),
});
