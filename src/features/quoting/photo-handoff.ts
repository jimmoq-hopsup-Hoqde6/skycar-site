// Carries the quote screen's photos to the repair request form while the customer stays in the app.
// Kept in memory only, so damage photos are never written to the device's storage.
let held: File[] = [];

export const MAX_REQUEST_PHOTOS = 3;

export function holdPhotos(files: File[]) { held = files; }
export function heldPhotos() { return held; }

/** A request holds three photos. Takes one from each damaged area first, so every area is shown when there is room. */
export function pickRequestPhotos<T>(areas: readonly (readonly T[])[], limit = MAX_REQUEST_PHOTOS): T[] {
  const picked: T[] = [];
  const most = Math.max(0, ...areas.map(area => area.length));
  for (let turn = 0; turn < most; turn++) for (const area of areas) if (turn < area.length && picked.length < limit) picked.push(area[turn]);
  return picked;
}
