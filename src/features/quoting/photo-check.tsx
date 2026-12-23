import { scanSummary, type PhotoScan } from "@/domain/quoting/photo-scan";
import { preparePhoto } from "@/features/care/prepare-photo";

export type PhotoCheckState = "checking" | "failed" | PhotoScan;

/** Sends a small copy of the photo to be checked. A failure never gets in the customer's way. */
export async function checkPhoto(file: File, panel: string): Promise<PhotoCheckState> {
  try {
    const photo = await preparePhoto(file, "photo.jpg");
    const response = await fetch(`/api/v1/quoting/photo-scans?panel=${encodeURIComponent(panel)}`, {
      method: "POST", cache: "no-store", credentials: "same-origin", headers: { "Content-Type": "image/jpeg" }, body: photo,
      signal: AbortSignal.timeout(58_000),
    });
    const envelope = await response.json();
    return response.ok && envelope?.data ? envelope.data as PhotoScan : "failed";
  } catch { return "failed"; }
}

/** The photo with a ring around each mark, or a short note. The ring is drawn over the photo, never into it. */
export function PhotoCheck({ url, check }: { url: string; check: PhotoCheckState }) {
  const scan = typeof check === "object" ? check : null;
  const text = scan ? scanSummary(scan) : check === "checking" ? "Looking for the damage…" : "We couldn’t check this photo. That’s fine, a technician will look at it.";
  return <div className="photo-check">
    {scan?.status === "found" && <div className="ringed">
      {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the customer's own photo */}
      <img src={url} alt="Your photo with the damage ringed"/>
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">{scan.marks.map(({ ring, sure }, index) => <g key={index}>
        <ellipse className="ring-edge" {...ring}/><ellipse className="ring" data-sure={sure ? "yes" : "no"} {...ring}/>
      </g>)}</svg>
    </div>}
    <p role="status">{text}</p>
  </div>;
}
