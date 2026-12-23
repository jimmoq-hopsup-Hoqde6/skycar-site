/** Builds an address on the AI quoting service. HTTPS only, except a local service while developing. Throws, so callers fail closed. */
export function serviceEndpoint(serviceUrl: string | undefined, path: string, environment: string): URL {
  if (!serviceUrl) throw new Error("AI quoting service is not configured");
  let base: URL;
  try { base = new URL(serviceUrl); } catch { throw new Error("QUOTING_SERVICE_URL is not a URL"); }
  if (base.protocol !== "https:" && !(environment === "demo" && ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname))) throw new Error("QUOTING_SERVICE_URL must use HTTPS");
  return new URL(path, base.href.endsWith("/") ? base : `${base.href}/`);
}
