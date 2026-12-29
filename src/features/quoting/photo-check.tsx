import { UNSURE_PANEL } from "@/domain/quoting/panels";
import { scanSummary, type PhotoScan } from "@/domain/quoting/photo-scan";
import { preparePhoto } from "@/features/care/prepare-photo";
import { Rings } from "./rings";

/** The seals let the server attach this check to the customer's request and price the damage in it. They mean nothing to the browser. */
export type PhotoCheckState = "checking" | "failed" | (PhotoScan & { detected_panel?: string | null; seal?: string; damage?: string | null });

/**
 * Sends a small copy of the photo to be checked. With `identify` the AI also says which panel it sees, so the screen can
 * ask when that isn't the one the customer chose. When the customer isn't sure, the AI is always asked. A failure never gets in the customer's way.
 */
export async function checkPhoto(file: File, panel: string, identify = false): Promise<PhotoCheckState> {
  try {
    const photo = await preparePhoto(file, "photo.jpg");
    const response = await fetch(`/api/v1/quoting/photo-scans?${new URLSearchParams(panel === UNSURE_PANEL ? { panel: "auto" } : identify ? { panel: "auto", chosen: panel } : { panel })}`, {
      method: "POST", cache: "no-store", credentials: "same-origin", headers: { "Content-Type": "image/jpeg" }, body: photo,
      signal: AbortSignal.timeout(58_000),
    });
    const envelope = await response.json();
    return response.ok && envelope?.data ? envelope.data as Exclude<PhotoCheckState, string> : "failed";
  } catch { return "failed"; }
}

/** The photo with a ring around each mark, or a short note. */
export function PhotoCheck({ url, check }: { url: string; check: PhotoCheckState }) {
  const scan = typeof check === "object" ? check : null;
  const text = scan ? scanSummary(scan) : check === "checking" ? "Looking for the damage…" : "We couldn’t check this photo. That’s fine, a technician will look at it.";
  return <div className="photo-check">
    {scan?.status === "found" && <div className="ringed">
      {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the customer's own photo */}
      <img src={url} alt="Your photo with the damage ringed"/>
      <Rings marks={scan.marks}/>
    </div>}
    <p role="status">{text}</p>
  </div>;
}
