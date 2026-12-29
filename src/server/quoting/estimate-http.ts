// POST /api/v1/quoting/estimates — the app's only door to the separate AI quoting service (#205, #203).
// The browser never talks to the service directly, so its address and key stay on the server.

import { isTrustedWriteOrigin } from "../http/request-origin.mjs";
import { areaForPricing } from "./photo-checks.ts";
import { serviceEndpoint } from "./service-endpoint.ts";
import {
  EstimateInputError,
  customerEstimate,
  estimateClearPanels,
  previewEstimate,
  readEstimateRequest,
  readServiceEstimate,
  type Estimate,
  type EstimateRequest,
} from "../../domain/quoting/estimate.ts";

type Code = "VALIDATION_FAILED" | "CSRF_FAILED" | "PAYLOAD_TOO_LARGE" | "UNSUPPORTED_MEDIA_TYPE" | "ESTIMATE_UNAVAILABLE" | "INTERNAL_ERROR";
class EstimateHttpError extends Error {
  code: Code;
  constructor(code: Code) { super(code); this.code = code; }
}

const errors: Record<Code, { status: number; message: string; retryable: boolean }> = {
  VALIDATION_FAILED: { status: 400, message: "Check the selected damage.", retryable: false },
  CSRF_FAILED: { status: 403, message: "Submit this request from Skycar.", retryable: false },
  PAYLOAD_TOO_LARGE: { status: 413, message: "Request body is too large.", retryable: false },
  UNSUPPORTED_MEDIA_TYPE: { status: 415, message: "Use application/json.", retryable: false },
  ESTIMATE_UNAVAILABLE: { status: 503, message: "An estimate isn't available right now. A technician will price your repair.", retryable: true },
  INTERNAL_ERROR: { status: 500, message: "Unable to prepare an estimate.", retryable: false },
};

const MAX_BODY_BYTES = 32 * 1024; // up to 12 areas with 3 sealed photo checks each

async function readBody(request: Request): Promise<unknown> {
  if (!isTrustedWriteOrigin(request)) throw new EstimateHttpError("CSRF_FAILED");
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") throw new EstimateHttpError("UNSUPPORTED_MEDIA_TYPE");
  const reader = request.body?.getReader();
  if (!reader) throw new EstimateHttpError("VALIDATION_FAILED");
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_BODY_BYTES) { await reader.cancel(); throw new EstimateHttpError("PAYLOAD_TOO_LARGE"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new EstimateHttpError("VALIDATION_FAILED"); }
}

export type EstimateProvider = (input: EstimateRequest) => Promise<Estimate>;

type ProviderConfig = {
  serviceUrl?: string;
  serviceKey?: string;
  environment?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

/**
 * Chooses where estimates come from:
 * - QUOTING_SERVICE_URL set: the separate AI quoting service (POST {url}/v1/estimates).
 * - Not set, outside production: the labelled preview stand-in, so the screen can be tried.
 * - Not set in production: no estimate (503); the customer can still send the job to technicians.
 */
export function createEstimateProvider({ serviceUrl, serviceKey, environment = "demo", fetch: fetcher = fetch, timeoutMs = 10_000 }: ProviderConfig): EstimateProvider {
  if (!serviceUrl) {
    if (environment === "production") return async () => { throw new Error("AI quoting service is not configured"); };
    return input => estimateClearPanels(input, async clear => previewEstimate(clear));
  }
  let endpoint: URL;
  // Fail closed per request rather than crash the app at start-up.
  try { endpoint = serviceEndpoint(serviceUrl, "v1/estimates", environment); } catch (error) { return async () => { throw error; }; }
  return request => estimateClearPanels(request, async input => {
    const response = await fetcher(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", ...(serviceKey ? { Authorization: `Bearer ${serviceKey}` } : {}) },
      body: JSON.stringify({ areas: input.areas.map(area => areaForPricing(area, serviceKey)) }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`AI quoting service answered ${response.status}`);
    return readServiceEstimate(await response.json(), input);
  });
}

export function estimateHandlers({ requestEstimate }: { requestEstimate: EstimateProvider }) {
  return {
    create: async (request: Request) => {
      const requestId = crypto.randomUUID();
      const json = (body: unknown, status: number) => Response.json({ ...body as object, meta: { requestId } }, {
        status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
      });
      try {
        let input: EstimateRequest;
        try { input = readEstimateRequest(await readBody(request)); }
        catch (error) { throw error instanceof EstimateInputError ? new EstimateHttpError("VALIDATION_FAILED") : error; }
        let estimate: Estimate;
        try { estimate = await requestEstimate(input); }
        catch { throw new EstimateHttpError("ESTIMATE_UNAVAILABLE"); }
        // Customers only ever see the all-in price: technician price + 15% service fee + GST (D-011).
        return json({ data: customerEstimate(estimate) }, 200);
      } catch (error) {
        const code: Code = error instanceof EstimateHttpError ? error.code : "INTERNAL_ERROR";
        const { status, message, retryable } = errors[code];
        // Never log request bodies, service addresses or keys.
        if (status >= 500) console.error(JSON.stringify({ event: "quoting_estimate_failure", requestId, code }));
        return json({ error: { code, message, fieldErrors: {}, retryable } }, status);
      }
    },
  };
}
