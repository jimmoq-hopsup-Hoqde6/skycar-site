import { photoScanApi } from "@/server/quoting/photo-scan";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // reading a photo can take much longer than a price
export const POST = photoScanApi.create;
