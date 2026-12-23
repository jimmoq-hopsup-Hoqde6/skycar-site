"use client";

/** Where the customer tapped, as shares of the photo's width and height. */
export type Spot = Readonly<{ x: number; y: number }>;
const RING = 0.1; // ring radius as a share of the photo's width, matching .spot-ring

/** The customer's own photo, with a ring where they tap. */
export function DamageSpot({ url, spot, onChange }: { url: string; spot: Spot | undefined; onChange: (spot: Spot | undefined) => void }) {
  return <div className="damage-spot">
    <p>{spot ? "Damage marked. Tap again to move the ring." : "Tap the damage on your photo (optional)."}</p>
    <button type="button" className="spot-photo" aria-label="Mark the damage on your photo" onClick={event => {
      const box = event.currentTarget.getBoundingClientRect();
      // A keyboard press has no position, so it puts the ring in the middle.
      onChange(event.detail === 0 ? { x: 0.5, y: 0.5 } : { x: Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)), y: Math.min(1, Math.max(0, (event.clientY - box.top) / box.height)) });
    }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the customer's own photo */}
      <img src={url} alt=""/>
      {spot && <span className="spot-ring" style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%` }}/>}
    </button>
    {spot && <button type="button" className="add-mark" onClick={() => onChange(undefined)}>Remove the ring</button>}
  </div>;
}

/** A copy of the photo with the ring drawn on it, so technicians see where to look. Falls back to the photo as it was. */
export async function withRing(file: File, spot: Spot | undefined): Promise<File> {
  if (!spot) return file;
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
      const context = canvas.getContext("2d");
      if (!context) return file;
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const [width, colour] of [[0.009, "#fff"], [0.005, "#ffb300"]] as const) {
        context.beginPath(); context.arc(spot.x * canvas.width, spot.y * canvas.height, RING * canvas.width, 0, Math.PI * 2);
        context.lineWidth = Math.max(2, width * canvas.width); context.strokeStyle = colour; context.stroke();
      }
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.88));
      return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
    } finally { bitmap.close(); }
  } catch { return file; }
}
