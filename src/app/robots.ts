import type { MetadataRoute } from "next";
import { getPublicEnvironment } from "@/server/env";

export const dynamic = "force-dynamic";

// Only the live site may appear in search results, and never its private areas.
export default function robots(): MetadataRoute.Robots {
  if (getPublicEnvironment() !== "production") return { rules: { userAgent: "*", disallow: "/" } };
  return { rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/auth/", "/garage", "/operations/", "/technician/", "/care/journey/", "/care/requests/", "/vouchers/view"] } };
}
