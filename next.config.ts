import type { NextConfig } from "next";

const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "geolocation=(self), microphone=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];
// An open page compares its own version with the server's (docs/APP_VERSION.md).
const version = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || "local";
const nextConfig: NextConfig = {
  env: { NEXT_PUBLIC_APP_VERSION: version },
  reactStrictMode: true,
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers: [...securityHeaders, { key: "X-Skycar-Version", value: version }] }],
};
export default nextConfig;
