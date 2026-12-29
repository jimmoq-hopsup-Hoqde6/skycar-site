import { UNSURE_PANEL, isPart, parentPart, partLabel } from "./panels.ts";
import { MAX_AREAS, MAX_PHOTOS_PER_AREA } from "./estimate.ts";

export const MAX_REPAIR_PHOTOS = MAX_AREAS * MAX_PHOTOS_PER_AREA;
export const PHOTO_VIEWS = ["wide", "close", "angle"] as const;
export type PhotoView = typeof PHOTO_VIEWS[number];
export const viewLabel = { wide: "Whole panel", close: "Close-up", angle: "Side angle" };
/** One photo of a panel can be of any kind, so only several photos of it are told apart. */
export const photoLabel = (view: PhotoView, count: number) => count === 1 ? "Damage photo" : viewLabel[view];
export type PhotoGroup = { panel: string; views: PhotoView[] };

export function readPhotoGroups(value: unknown, count: number): PhotoGroup[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_AREAS) throw new Error("Invalid repair panels");
  const groups = value.map(group => {
    if (!group || typeof group.panel !== "string" || (group.panel !== UNSURE_PANEL && !isPart(group.panel)) || parentPart(group.panel) !== group.panel ||
      !Array.isArray(group.views) || !group.views.length ||
      // One clear photo is enough. Any others keep the usual order, each once.
      !group.views.every((view: unknown, index: number) => PHOTO_VIEWS.indexOf(view as PhotoView) > (index ? PHOTO_VIEWS.indexOf(group.views[index - 1]) : -1))) throw new Error("Each panel needs a photo");
    return {panel: group.panel as string, views: [...group.views] as PhotoView[]};
  });
  if (count !== groups.reduce((n, group) => n + group.views.length, 0)) throw new Error("Missing repair photos");
  return groups;
}

export function photoSlots(groups: PhotoGroup[]) {
  let slot = 0;
  return groups.flatMap(({ panel, views }, area) => views.map(view => ({ area, panel, view, slot: ++slot })));
}

export function panelHeading(group: PhotoGroup, groups: PhotoGroup[], index: number) {
  const marks = groups.slice(0, index + 1).filter(other => other.panel === group.panel).length;
  return partLabel(group.panel) + (groups.filter(other => other.panel === group.panel).length > 1 ? ` · mark ${marks}` : "");
}

export function groupsFromManifest(entries: { repair?: { panel:string; area:number; view:PhotoView; slot:number } }[]) {
  if (!entries.some(entry => entry.repair)) return [];
  const groups: PhotoGroup[] = [];
  for (const [index, entry] of entries.entries()) {
    const repair = entry.repair;
    if (!repair || repair.slot !== index + 1) throw new Error("Incomplete repair layout");
    if (repair.area === groups.length) groups.push({ panel: repair.panel, views: [] });
    const group = groups.at(-1);
    if (!group || repair.area !== groups.length - 1 || repair.panel !== group.panel) throw new Error("Invalid panel sequence");
    group.views.push(repair.view);
  }
  return readPhotoGroups(groups, entries.length);
}
