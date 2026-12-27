// Raw photos stay in memory until the customer sends the request.
import type { PhotoGroup } from "@/domain/quoting/repair-photos";
let held: File[] = [];
let groups: PhotoGroup[] = [];
export function holdPhotos(files: File[], layout: PhotoGroup[] = []) { held = files; groups = layout; }
export function heldPhotos() { return held; }
export function heldPhotoGroups() { return groups; }
