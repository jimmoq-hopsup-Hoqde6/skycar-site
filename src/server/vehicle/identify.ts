import "server-only";
import { carScanMode, createPhotoReader, createPlateApiLookup, identifyHandlers } from "@/server/vehicle/identify-http";

export const identifyApi = identifyHandlers({
  enabled: () => carScanMode() === "on",
  readPhoto: createPhotoReader({
    serviceUrl: process.env.QUOTING_SERVICE_URL || undefined,
    serviceKey: process.env.QUOTING_SERVICE_KEY || undefined,
    environment: process.env.SKYCAR_ENV ?? "demo",
  }),
  lookup: createPlateApiLookup({ key: process.env.PLATEAPI_KEY || undefined }),
});
