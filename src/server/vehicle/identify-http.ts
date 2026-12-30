// POST /api/v1/vehicles/identify — finds a customer's car. The body is one JPEG of the front of the car, or a typed
// { plate, state }. Neither the photo nor the plate is saved or logged here. See docs/VEHICLE_LOOKUP.md.

import { isTrustedWriteOrigin } from "../http/request-origin.mjs";
import { HOME_STATE, readPhotoReading, readPlateApi, readPlateRequest, type Found, type Identified, type PhotoReading, type Plate } from "../../domain/vehicle/identify.ts";
import type { TakeCheck } from "../quoting/photo-check-limit.ts";
import { serviceEndpoint } from "../quoting/service-endpoint.ts";

type Env = Record<string, string | undefined>;
export type CarScanMode = "off" | "practice" | "on";

/** Off unless VEHICLE_LOOKUP says otherwise: a real lookup costs money and shares the photo. Production has no practice mode. */
export function carScanMode(env: Env = process.env): CarScanMode {
  if (env.VEHICLE_LOOKUP === "practice") return (env.SKYCAR_ENV ?? "demo") === "production" ? "off" : "practice";
  return env.VEHICLE_LOOKUP === "on" && env.QUOTING_SERVICE_URL && env.PLATEAPI_KEY ? "on" : "off";
}

export type PhotoReader = (photo: Uint8Array) => Promise<PhotoReading>;
/** Any provider that turns a plate into a car fits here, so PlateAPI can be swapped without touching the rest. */
export type PlateLookup = (plate: Plate) => Promise<Found | null>;

export function createPhotoReader({ serviceUrl, serviceKey, environment = "demo", fetch: fetcher = fetch, timeoutMs = 22_000 }: {
  serviceUrl?: string; serviceKey?: string; environment?: string; fetch?: typeof fetch; timeoutMs?: number;
}): PhotoReader {
  return async photo => {
    const response = await fetcher(serviceEndpoint(serviceUrl, "v1/photos/plate", environment), {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", ...(serviceKey ? { Authorization: `Bearer ${serviceKey}` } : {}) },
      body: JSON.stringify({ image: Buffer.from(photo).toString("base64") }),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`AI quoting service answered ${response.status}`);
    return readPhotoReading(await response.json());
  };
}

/** PlateAPI's per-minute limit, one lookup on the free plan. A used-up month also answers 429, but waiting doesn't help there. */
export class LookupTooSoon extends Error {}

export function createPlateApiLookup({ key, fetch: fetcher = fetch, timeoutMs = 10_000 }: { key?: string; fetch?: typeof fetch; timeoutMs?: number }): PlateLookup {
  return async ({ text, state }) => {
    if (!key) throw new Error("PlateAPI is not configured");
    const response = await fetcher(`https://api.plateapi.com.au/api/v1/lookup?${new URLSearchParams({ plate: text, state })}`, {
      headers: { "X-API-Key": key, Accept: "application/json" }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status === 429 && (await response.json().catch(() => null))?.code === "rate_limited") throw new LookupTooSoon("PlateAPI asked to wait");
    if (!response.ok) throw new Error(`PlateAPI answered ${response.status}`);
    return readPlateApi(await response.json());
  };
}

/** Remembers the car a plate belongs to, so the same plate isn't paid for twice. See lookup-results.ts. */
export type SavedLookups = { read: (plate: Plate) => Promise<Found | null>; save: (plate: Plate, found: Found) => Promise<void> };

/**
 * Slows down anyone trying plate after plate. Counts live in this server's memory, so several servers each allow this
 * much. The daily limits in lookup-limit.ts are shared by all servers. PlateAPI's plan also stops at its monthly allowance.
 */
export function createLookupLimiter({ perAddress = 8, total = 60, windowMs = 10 * 60_000, now = Date.now } = {}) {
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

const errors = {
  NOT_FOUND: { status: 404, message: "Car lookup is switched off." },
  VALIDATION_FAILED: { status: 400, message: "Check the number plate and state." },
  CSRF_FAILED: { status: 403, message: "Submit this request from Skycar." },
  PAYLOAD_TOO_LARGE: { status: 413, message: "This photo is too large." },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, message: "Send a JPEG photo or a number plate." },
  RATE_LIMITED: { status: 429, message: "That’s a lot of tries. Please wait a few minutes, or choose your car by hand." },
  DAILY_LIMIT_REACHED: { status: 429, message: "We can’t look up more cars today. Please choose your car by hand." },
  LOOKUP_UNAVAILABLE: { status: 503, message: "We can’t look up your car right now." },
  INTERNAL_ERROR: { status: 500, message: "We can’t look up your car right now." },
} as const;
type Code = keyof typeof errors;
class LookupHttpError extends Error {
  code: Code;
  constructor(code: Code) { super(code); this.code = code; }
}

const MAX_PHOTO_BYTES = 1_000_000; // the browser shrinks photos to under 900 kB first

async function readBytes(request: Request, limit: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new LookupHttpError("VALIDATION_FAILED");
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) { await reader.cancel(); throw new LookupHttpError("PAYLOAD_TOO_LARGE"); }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export function identifyHandlers({ enabled, readPhoto, lookup, allow = createLookupLimiter(), take = async () => "ok", saved, now = Date.now }: {
  enabled: () => boolean; readPhoto: PhotoReader; lookup: PlateLookup; allow?: (address: string) => boolean; take?: TakeCheck; saved?: SavedLookups; now?: () => number;
}) {
  return {
    create: async (request: Request) => {
      const requestId = crypto.randomUUID();
      const json = (body: object, status: number, meta = {}) => Response.json({ ...body, meta: { requestId, ...meta } }, {
        status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
      });
      try {
        if (!enabled()) throw new LookupHttpError("NOT_FOUND");
        if (!isTrustedWriteOrigin(request)) throw new LookupHttpError("CSRF_FAILED");
        const type = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
        if (type !== "image/jpeg" && type !== "application/json") throw new LookupHttpError("UNSUPPORTED_MEDIA_TYPE");
        const bytes = await readBytes(request, type === "image/jpeg" ? MAX_PHOTO_BYTES : 1024);
        // A car already found by its plate only needs its colour, so its photo doesn't cost a second lookup.
        const looksOnly = type === "image/jpeg" && new URL(request.url).searchParams.get("only") === "looks";
        let plate: Plate | null = null;
        if (type === "application/json") {
          try { plate = readPlateRequest(JSON.parse(bytes.toString("utf8"))); } catch { /* answered below */ }
          if (!plate) throw new LookupHttpError("VALIDATION_FAILED");
        } else if (bytes.length < 128 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new LookupHttpError("VALIDATION_FAILED");
        // Vercel owns this header, so a visitor can't choose it. The address is only counted, never logged.
        const address = request.headers.get("x-vercel-forwarded-for")?.split(",")[0].trim() || "unknown";
        if (!allow(address)) throw new LookupHttpError("RATE_LIMITED");
        // Trouble with the saved lookups only means paying for this one again.
        const recall = async (asked: Plate | null) => { try { return asked && saved ? await saved.read(asked) : null; } catch { return null; } };
        let known = await recall(plate);
        // A plate that is already known costs nothing, so only the rest count towards the daily limits.
        let taken: Awaited<ReturnType<TakeCheck>> = "ok";
        try { if (!known) taken = await take(address); } catch { throw new LookupHttpError("LOOKUP_UNAVAILABLE"); }
        if (taken !== "ok") {
          // So we notice when real customers run into a limit. Never says who.
          console.warn(JSON.stringify({ event: "vehicle_lookup_limit", requestId, limit: taken }));
          throw new LookupHttpError("DAILY_LIMIT_REACHED");
        }

        const started = now();
        let looks: Pick<Identified, "style" | "colour"> = { style: null, colour: null }, photoMs: number | null = null;
        if (!plate) {
          let reading: PhotoReading;
          try { reading = await readPhoto(bytes); } catch { throw new LookupHttpError("LOOKUP_UNAVAILABLE"); }
          photoMs = now() - started;
          looks = { style: reading.style, colour: reading.colour };
          plate = looksOnly ? null : reading.plate && { text: reading.plate.text, state: reading.plate.state ?? HOME_STATE };
          known = await recall(plate);
        }
        let result: Identified, lookupMs: number | null = null;
        if (!plate) result = { status: "unreadable", plate, cars: [], ...looks };
        else {
          const asked = now();
          try {
            const found = known ?? await lookup(plate);
            if (found && !known && saved) try { await saved.save(plate, found); } catch { console.warn(JSON.stringify({ event: "vehicle_lookup_not_saved", requestId })); }
            result = found ? { status: "found", plate, cars: found.cars, style: found.style ?? looks.style, colour: looks.colour } : { status: "not_found", plate, cars: [], ...looks };
          } catch (error) { result = { status: "lookup_unavailable", plate, cars: [], ...looks, ...(error instanceof LookupTooSoon ? { wait: true } : {}) }; }
          lookupMs = now() - asked;
        }
        // Real waiting times, for checking the promise of a quick answer. Never the plate, the car or the photo.
        const timing = { photo_ms: photoMs, lookup_ms: lookupMs };
        console.info(JSON.stringify({ event: "vehicle_lookup", requestId, status: result.status, ...(result.wait ? { wait: true } : {}), saved: known !== null, ...timing }));
        return json({ data: result }, 200, { timing });
      } catch (error) {
        const code: Code = error instanceof LookupHttpError ? error.code : "INTERNAL_ERROR";
        const { status, message } = errors[code];
        if (status >= 500) console.error(JSON.stringify({ event: "vehicle_lookup_failure", requestId, code }));
        return json({ error: { code, message, fieldErrors: {}, retryable: status === 503 || code === "RATE_LIMITED" } }, status);
      }
    },
  };
}
