// Carries a photo check from the quote screen to the saved job. The customer's browser holds the check until they send
// the request, so it is sealed: they can't change it, read past prices in it, or attach it to a different photo.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { partLabel } from "../../domain/quoting/panels.ts";
import { readJobPhotoChecks, readServiceScan, type JobPhotoCheck, type ServiceScan } from "../../domain/quoting/photo-scan.ts";

type Check = { panel: string; scan: ServiceScan };
type StoredPhoto = { hash: string };
type Db = any;

const MAX_SEAL = 8_000;
const sealKey = (secret: string) => createHash("sha256").update(`skycar-photo-check:${secret}`).digest();
const hashOf = (photo: Uint8Array) => createHash("sha256").update(photo).digest("hex");
const log = (event: string) => console.error(JSON.stringify({ event }));

export function sealPhotoCheck(photo: Uint8Array, check: Check, secret: string): string {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", sealKey(secret), iv);
  const sealed = Buffer.concat([cipher.update(JSON.stringify({ photo: hashOf(photo), ...check }), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64url");
}

function openPhotoCheck(seal: unknown, secret: string): (Check & { photo: string }) | null {
  if (typeof seal !== "string" || seal.length > MAX_SEAL) return null;
  try {
    const bytes = Buffer.from(seal, "base64url"), decipher = createDecipheriv("aes-256-gcm", sealKey(secret), bytes.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(bytes.subarray(12, 28));
    const { photo, panel, scan } = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8"));
    return { photo, panel, scan: readServiceScan(scan) };
  } catch { return null; }
}

/** Keeps the check of each photo that was really sent. A lost check is logged and never affects the request. */
export async function savePhotoChecks({ db, requestId, photos, seals, secret }: { db: Db; requestId: string; photos: readonly StoredPhoto[]; seals: unknown; secret: string | undefined }) {
  if (!secret || !Array.isArray(seals) || !photos.length) return;
  try {
    const checks = seals.slice(0, 3).map(seal => openPhotoCheck(seal, secret)).filter(check => check !== null);
    const rows = photos.flatMap(({ hash }, index) => {
      const check = checks.find(item => item.photo === hash);
      return check && check.scan.marks.length ? [{ request_id: requestId, slot: index + 1, panel: check.panel, marks: check.scan.marks, scan_version: check.scan.scan_version }] : [];
    });
    if (!rows.length) return;
    const { error } = await db.from("care_request_photo_checks").upsert(rows, { onConflict: "request_id,slot", ignoreDuplicates: true });
    if (error) log("photo_checks_not_saved");
  } catch { log("photo_checks_not_saved"); }
}

/** Empty when there are none or they can't be read: the technician still has the photos. Callers check access first. */
export async function readSavedPhotoChecks(db: Db, requestId: string, slots: readonly number[]): Promise<JobPhotoCheck[]> {
  if (!slots.length) return [];
  try {
    const { data, error } = await db.from("care_request_photo_checks").select("slot,panel,marks").eq("request_id", requestId).in("slot", slots).order("slot");
    if (error) { log("photo_checks_not_read"); return []; }
    return readJobPhotoChecks(data.map(({ slot, panel, marks }: { slot: number; panel: string; marks: unknown }) => ({ slot, label: partLabel(panel), marks })), slots);
  } catch { log("photo_checks_not_read"); return []; }
}
