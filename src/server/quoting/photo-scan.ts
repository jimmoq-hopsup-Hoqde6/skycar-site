import "server-only";
import { createPhotoScanner, photoScanEnabled, photoScanHandlers } from "@/server/quoting/photo-scan-http";

export const photoScanApi = photoScanHandlers({
  enabled: () => photoScanEnabled(),
  sealSecret: process.env.QUOTING_SERVICE_KEY || undefined,
  scan: createPhotoScanner({
    serviceUrl: process.env.QUOTING_SERVICE_URL || undefined,
    serviceKey: process.env.QUOTING_SERVICE_KEY || undefined,
    environment: process.env.SKYCAR_ENV ?? "demo",
  }),
});
