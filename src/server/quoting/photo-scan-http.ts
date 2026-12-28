// POST /api/v1/quoting/photo-scans?panel=… with one JPEG as the body: finds the damage to ring on a customer's photo.
// With panel=auto the AI also says which panel it sees; &chosen=… is the panel the customer tapped, which wins unless the
// photo clearly shows another one. The screen then asks the customer.
// The photo passes straight through to the AI quoting service. It is never saved or logged here.

import { isTrustedWriteOrigin } from "../http/request-origin.mjs";
import { isPart, parentPart, photoDisagrees } from "../../domain/quoting/panels.ts";
import { customerScan, readServiceScan, type ServiceScan } from "../../domain/quoting/photo-scan.ts";
import { sealDamage, sealPhotoCheck } from "./photo-checks.ts";
import type { TakeCheck } from "./photo-check-limit.ts";
import { serviceEndpoint } from "./service-endpoint.ts";

const errors = {
  NOT_FOUND: { status: 404, message: "Photo checks are switched off." },
  VALIDATION_FAILED: { status: 400, message: "Send one photo of a car panel." },
  CSRF_FAILED: { status: 403, message: "Submit this request from Skycar." },
  PAYLOAD_TOO_LARGE: { status: 413, message: "This photo is too large." },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, message: "Use image/jpeg." },
  RATE_LIMITED: { status: 429, message: "That’s a lot of photos. Please wait a few minutes." },
  DAILY_LIMIT_REACHED: { status: 429, message: "No more photo checks today. You can still send your photos: a technician will look at them." },
  SCAN_UNAVAILABLE: { status: 503, message: "The photo check isn’t available right now." },
  INTERNAL_ERROR: { status: 500, message: "Unable to check this photo." },
} as const;
type Code = keyof typeof errors;
class ScanHttpError extends Error {
  code: Code;
  constructor(code: Code) { super(code); this.code = code; }
}

const MAX_PHOTO_BYTES = 1_000_000; // the browser shrinks photos to under 900 kB first

export type PhotoScanner = (input: { panel: string; photo: Uint8Array }) => Promise<ServiceScan>;

/** Off unless QUOTING_PHOTO_SCAN is "on" and the service has an address: every check costs money and shares a photo. */
export const photoScanEnabled = (env: Record<string, string | undefined> = process.env) => env.QUOTING_PHOTO_SCAN === "on" && Boolean(env.QUOTING_SERVICE_URL);

export function createPhotoScanner({ serviceUrl, serviceKey, environment = "demo", fetch: fetcher = fetch, timeoutMs = 50_000 }: {
  serviceUrl?: string; serviceKey?: string; environment?: string; fetch?: typeof fetch; timeoutMs?: number;
}): PhotoScanner {
  return async ({ panel, photo }) => {
    const response = await fetcher(serviceEndpoint(serviceUrl, "v1/photos/scan", environment), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", ...(serviceKey ? { Authorization: `Bearer ${serviceKey}` } : {}) },
      body: JSON.stringify({ panel, image: Buffer.from(photo).toString("base64") }),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`AI quoting service answered ${response.status}`);
    return readServiceScan(await response.json());
  };
}

/**
 * Slows down anyone sending photo after photo. Counts live in this server's memory, so several servers each allow this
 * much. The daily limits in photo-check-limit.ts are shared by all servers and cap the cost.
 */
export function createScanLimiter({ perAddress = 20, total = 300, windowMs = 10 * 60_000, now = Date.now } = {}) {
  let started = 0, all = 0;
  const seen = new Map<string, number>();
  return (address: string) => {
    if (now() - started >= windowMs) { started = now(); all = 0; seen.clear(); }
    const count = seen.get(address) ?? 0;
    if (count >= perAddress || all >= total) return false;
    seen.set(address, count + 1); all++;
    return true;
  };
}

async function readPhoto(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new ScanHttpError("VALIDATION_FAILED");
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > MAX_PHOTO_BYTES) { await reader.cancel(); throw new ScanHttpError("PAYLOAD_TOO_LARGE"); }
    chunks.push(value);
  }
  const photo = Buffer.concat(chunks);
  if (length < 128 || photo[0] !== 0xff || photo[1] !== 0xd8 || photo[2] !== 0xff) throw new ScanHttpError("VALIDATION_FAILED");
  return photo;
}

export function photoScanHandlers({ enabled, scan, sealSecret, allow = createScanLimiter(), take = async () => "ok" }: { enabled: () => boolean; scan: PhotoScanner; sealSecret?: string; allow?: (address: string) => boolean; take?: TakeCheck }) {
  return {
    create: async (request: Request) => {
      const requestId = crypto.randomUUID();
      const json = (body: object, status: number) => Response.json({ ...body, meta: { requestId } }, {
        status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
      });
      try {
        if (!enabled()) throw new ScanHttpError("NOT_FOUND");
        if (!isTrustedWriteOrigin(request)) throw new ScanHttpError("CSRF_FAILED");
        if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "image/jpeg") throw new ScanHttpError("UNSUPPORTED_MEDIA_TYPE");
        const query = new URL(request.url).searchParams, panel = query.get("panel") ?? "", chosen = query.get("chosen");
        const isPanel = (key: string) => isPart(key) && parentPart(key) === key;
        if (panel !== "auto" && !isPanel(panel)) throw new ScanHttpError("VALIDATION_FAILED");
        if (chosen !== null && (panel !== "auto" || !isPanel(chosen))) throw new ScanHttpError("VALIDATION_FAILED");
        const photo = await readPhoto(request);
        // Vercel owns this header, so a visitor can't choose it. The address is only counted, never logged.
        const address = request.headers.get("x-vercel-forwarded-for")?.split(",")[0].trim() || "unknown";
        if (!allow(address)) throw new ScanHttpError("RATE_LIMITED");
        let taken: Awaited<ReturnType<TakeCheck>>;
        try { taken = await take(address); }
        catch { throw new ScanHttpError("SCAN_UNAVAILABLE"); }
        if (taken !== "ok") {
          // So we notice when real customers run into a limit. Never says who.
          console.warn(JSON.stringify({ event: "photo_check_limit", requestId, limit: taken }));
          throw new ScanHttpError("DAILY_LIMIT_REACHED");
        }
        let result: ServiceScan;
        try { result = await scan({ panel, photo }); }
        catch { throw new ScanHttpError("SCAN_UNAVAILABLE"); }
        // The seal travels with the customer's request, so technicians get the full check without paying for a second one.
        const candidate = result.detected_panel;
        const identified = typeof candidate === "string" && isPanel(candidate) && result.status !== "retake" ? candidate : null;
        const resolvedPanel = panel !== "auto" ? panel : chosen && !(identified && photoDisagrees(chosen, identified)) ? chosen : identified;
        const seal = resolvedPanel && sealSecret && result.status === "found" ? { seal: sealPhotoCheck(photo, { panel: resolvedPanel, scan: result }, sealSecret), damage: sealDamage({ panel: resolvedPanel, scan: result }, sealSecret) } : {};
        return json({ data: { ...customerScan(result), ...(panel === "auto" ? { detected_panel: identified } : {}), ...seal } }, 200);
      } catch (error) {
        const code: Code = error instanceof ScanHttpError ? error.code : "INTERNAL_ERROR";
        const { status, message } = errors[code];
        if (status >= 500) console.error(JSON.stringify({ event: "quoting_photo_scan_failure", requestId, code }));
        return json({ error: { code, message, fieldErrors: {}, retryable: status === 503 || code === "RATE_LIMITED" } }, status);
      }
    },
  };
}
