// Panel catalogue for the customer quote screen (#205). Geometry is taken from the design in
// docs/ai-quoting/skycar-repair-analysis.html (PR #201). Side-view paths are drawn in a 1774-wide
// space, front and rear paths in a 560-wide space; the screen scales them onto a 1000 x 562.5 scene.
// Left and right are from the driver's seat. The left view mirrors the right-side photo.

export type View = "front" | "right" | "rear" | "left";
export type Shape = Readonly<{ key: string; path: string; group: string }>;

export const VIEWS: readonly View[] = ["front", "right", "rear", "left"];
export const VIEW_NAMES: Record<View, string> = { front: "Front", right: "Right side", rear: "Rear", left: "Left side" };

const labels = new Map<string, string>();
const groups = new Map<string, string[]>();
const shapes = new Map<View, Shape[]>(VIEWS.map(view => [view, []]));

function register(view: View, key: string, label: string, path: string, group = "") {
  shapes.get(view)!.push({ key, path, group });
  if (!labels.has(key)) labels.set(key, label);
  if (group) {
    const members = groups.get(group) ?? [];
    if (!members.includes(key)) members.push(key);
    groups.set(group, members);
  }
}

function ellipse(x: number, y: number, rx: number, ry: number) {
  return `M ${x - rx} ${y} a ${rx} ${ry} 0 1 0 ${2 * rx} 0 a ${rx} ${ry} 0 1 0 ${-2 * rx} 0 Z`;
}

for (const side of ["right", "left"] as const) {
  const name = side[0].toUpperCase() + side.slice(1);
  const add = (id: string, label: string, path: string, group?: string) =>
    register(side, `${side}-${id}`, `${name} ${label}`, path, group ? `${side}-${group}` : "");
  register(side, "boot", "Boot lid", "M68 334 L141 233 160 221 221 227 136 334Z");
  add("front-door", "front door", "M807 320 L1248 351 Q1270 376 1272 426 L1261 643 827 639 Q848 500 807 320Z", "front-door");
  add("rear-door", "rear door", "M437 309 L806 320 Q845 482 823 639 L565 637 Q556 505 443 434Z", "rear-door");
  add("quarter", "rear quarter panel", "M77 327 L429 323 445 438 Q292 367 213 500 L75 503Z", "rear-wheel");
  add("guard", "front guard", "M1257 348 Q1450 348 1608 384 L1689 420 1653 459 Q1473 325 1310 495 L1272 603 1273 430Z", "front-wheel");
  add("sill", "sill", "M557 645 L1300 649 1296 674 556 679Z");
  register(side, `rear-${side}-bumper`, `Rear ${side} bumper corner`, "M61 503 L222 504 Q198 559 204 615 L78 598 61 560Z", "rear-bumper");
  register(side, `front-${side}-bumper`, `Front ${side} bumper corner`, "M1613 391 L1708 430 1718 473 1713 592 1718 630 1632 645 Q1654 526 1596 438Z", "front-bumper");
  for (const [end, x, y] of [["rear", 397, 614], ["front", 1466, 607]] as const) {
    const id = `${end}-wheel`;
    add(`${end}-rim`, `${end} wheel rim`, ellipse(x, y, 117, 119), id);
    const arch = `M ${x - 198} ${y} C ${x - 190} ${y - 284} ${x + 186} ${y - 290} ${x + 199} ${y} L ${x + 181} ${y} C ${x + 176} ${y - 257} ${x - 173} ${y - 253} ${x - 178} ${y} Z`;
    const trim = `M ${x - 186} ${y} C ${x - 178} ${y - 251} ${x + 171} ${y - 254} ${x + 184} ${y} L ${x + 165} ${y} C ${x + 152} ${y - 227} ${x - 155} ${y - 223} ${x - 166} ${y} Z`;
    add(`${end}-arch`, `${end} painted wheel arch`, arch, id);
    if (end === "rear") {
      add("rear-flare", "rear quarter flare", "M211 614 C214 489 314 394 447 436 L451 450 C345 415 240 499 231 614Z", id);
      add("rear-door-flare", "rear door flare", "M447 436 C529 455 573 536 581 614 L562 614 C554 537 511 469 451 450Z", "rear-door");
    } else add("front-flare", "front guard flare", trim, id);
  }
  add("a-pillar", "front roof pillar (A-pillar)", "M909 175 L967 186 L1051 219 L1136 261 L1253 333 L1256 344 L1222 335 L1136 283 L1048 238 L962 202 L909 188Z");
  add("b-pillar", "centre roof pillar (B-pillar)", "M737 183 L782 180 L826 322 L762 322Z");
  add("c-pillar", "rear roof pillar (C-pillar)", "M180 313 L291 233 L419 216 L335 305 L363 313Z");
  add("rear-handle", "rear door handle", "M470 341 L568 351 571 378 472 370Z", "rear-door");
  add("front-handle", "front door handle", "M850 363 L949 375 949 400 852 389Z", "front-door");
  add("front-door-flare", "front door flare (if fitted)", "M833 601 Q1030 620 1262 613 L1261 638 827 635Z", "front-door");
  add("mirror", "mirror cap", "M1120 328 Q1116 284 1157 287 Q1199 287 1206 334 L1195 342 1121 337Z", "front-door");
}

for (const view of ["front", "rear"] as const) {
  const front = view === "front", start = front ? "Front" : "Rear", group = `${view}-bumper`;
  const body = front ? "M117 137 Q174 142 204 143 L356 143 436 138 435 205 430 221 129 221 116 202Z" : "M132 144 Q170 155 186 158 L374 158 425 146 423 201 409 213 149 213 134 197Z";
  register(view, `${view}-whole`, `${start} bumper · full width`, body, group);
  const l = front ? "M121 135 Q158 144 197 145 L202 189 171 221 138 218 124 201Z" : "M133 147 L189 161 198 180 171 208 145 207 133 190Z";
  const r = front ? "M439 135 Q401 144 363 145 L358 189 389 221 422 218 436 201Z" : "M427 147 L371 161 362 180 389 208 415 207 427 190Z";
  for (const [name, d] of [[front ? "right" : "left", l], [front ? "left" : "right", r]]) register(view, `${view}-${name}-bumper`, `${start} ${name} bumper corner`, d, group);
  if (!front) register(view, "boot", "Boot lid", "M176 108 L384 108 380 151 Q377 160 369 160 L191 160 Q181 157 181 151Z");
  if (front) {
    register(view, "right-a-pillar", labels.get("right-a-pillar")!, "M185 18 L189 18 L181 38 L168 81 L155 82 L163 61 L172 38 L177 27Z");
    register(view, "left-a-pillar", labels.get("left-a-pillar")!, "M375 18 L371 18 L379 38 L392 81 L405 82 L397 61 L388 38 L383 27Z");
  } else {
    register(view, "left-c-pillar", labels.get("left-c-pillar")!, "M176 37 L188 35 L178 77 L160 80 L166 60Z");
    register(view, "right-c-pillar", labels.get("right-c-pillar")!, "M384 37 L372 35 L382 77 L400 80 L394 60Z");
  }
  for (const [side, x] of [[front ? "right" : "left", front ? 130 : 139], [front ? "left" : "right", front ? 428 : 418]] as const) {
    register(view, `${side}-mirror`, `${side[0].toUpperCase()}${side.slice(1)} mirror cap`, ellipse(x, 78, 15, 9));
  }
}
register("front", "bonnet", "Bonnet", "M147 84 Q280 78 405 84 L355 128 Q280 137 205 128Z");
register("front", "roof", "Roof", "M174 22 Q183 8 200 9 L360 9 Q377 10 386 22 Q280 16 174 22Z");

/** Parts that can only be repaired by paintless dent repair. */
export const PDR_ONLY: ReadonlySet<string> = new Set(["bonnet", "roof"]);

/** A door or quarter panel and the add-ons that one photo of it can show. */
export const FAMILIES = new Map<string, readonly string[]>();
const parentOf = new Map<string, string>();
for (const side of ["right", "left"]) {
  const family = (parent: string, ids: string[]) => {
    const parts = ids.map(id => `${side}-${id}`);
    FAMILIES.set(`${side}-${parent}`, parts);
    for (const part of parts) parentOf.set(part, `${side}-${parent}`);
  };
  family("front-door", ["front-door", "mirror", "front-handle", "front-door-flare"]);
  family("rear-door", ["rear-door", "rear-handle", "rear-door-flare"]);
  family("quarter", ["quarter", "rear-arch", "rear-flare"]);
  family("guard", ["guard", "front-arch", "front-flare"]);
}

/** The customer can't tell which panel it is. A technician finds out from the photos, so there is never an AI price for it. */
export const UNSURE_PANEL = "not-sure";

export const isPart = (key: string) => labels.has(key);
export const partLabel = (key: string) => labels.get(key) ?? (key === UNSURE_PANEL ? "Panel to be confirmed" : key);
export const parentPart = (key: string) => parentOf.get(key) ?? key;
export const shapesFor = (view: View): readonly Shape[] => shapes.get(view)!;
export const groupMembers = (group: string): readonly string[] | undefined => groups.get(group);

/** Parts a customer can choose from the list, sorted by name (PDR-only parts listed separately). */
export const PART_OPTIONS: readonly { key: string; label: string }[] = [...labels]
  .filter(([key]) => !PDR_ONLY.has(key))
  .sort((a, b) => a[1].localeCompare(b[1]))
  .map(([key, label]) => ({ key, label }));

/** The view that shows a part best. */
export function homeView(key: string): View {
  if (PDR_ONLY.has(key)) return "front";
  if (key.includes("bumper") || key.endsWith("-whole")) return key.startsWith("front") ? "front" : "rear";
  if (key === "boot") return "rear";
  return key.startsWith("left") ? "left" : "right";
}

const bumperEnd = (key: string) => /^(front|rear)-(?:whole|(?:left|right)-bumper)$/.exec(key)?.[1];
const sideOf = (key: string) => /^(?:front-|rear-)?(left|right)-/.exec(key)?.[1];

/**
 * Whether a photo that looks like one panel is worth a question when the customer chose another. A full bumper and its
 * corner are the same place. A sill or roof pillar is always photographed with its neighbours, so only the side counts.
 */
export function photoDisagrees(chosen: string, seen: string) {
  if (chosen === seen) return false;
  const end = bumperEnd(chosen);
  if (end && end === bumperEnd(seen) && (chosen.endsWith("-whole") || seen.endsWith("-whole"))) return false;
  if (/-(sill|pillar)$/.test(chosen)) return Boolean(sideOf(seen)) && sideOf(seen) !== sideOf(chosen);
  return true;
}

/** Short name of a part inside its family, e.g. "Mirror cap". */
export function shortName(key: string) {
  if (key.endsWith("-door")) return "Door";
  if (key.endsWith("-mirror")) return "Mirror cap";
  if (key.endsWith("-handle")) return "Door handle";
  if (key.endsWith("-front-door-flare")) return "Door flare (if fitted)";
  if (key.endsWith("-rear-door-flare")) return "Door flare";
  if (key.endsWith("-rear-flare")) return "Quarter-panel flare";
  if (key.endsWith("-front-flare")) return "Guard flare";
  if (key.endsWith("-arch")) return "Painted arch";
  if (key.endsWith("-quarter")) return "Quarter panel";
  if (key.endsWith("-guard")) return "Front guard";
  if (key.endsWith("-whole")) return "Full bumper";
  if (key.endsWith("-bumper")) return key.includes("-left-") ? "Left corner" : "Right corner";
  return partLabel(key);
}

/** Name of one damaged area: its parent panel and the parts selected with it. */
export function areaName(panel: string, parts: Iterable<string>) {
  const chosen = new Set(parts);
  const ordered = (FAMILIES.get(panel) ?? [panel]).filter(key => chosen.has(key));
  if (ordered.length <= 1) return partLabel(ordered[0] ?? panel);
  return `${partLabel(panel)} · ${ordered.map(shortName).join(" + ")}`;
}

/** Photo guidance for a part, from the design. A dent (or unsure) asks for an extra angled photo. */
export function photoSteps(key: string, damage: "scratch" | "dent" | "unsure") {
  const name = partLabel(key).toLowerCase();
  let wide = `Show the whole ${name} and its surrounding panel gaps.`;
  if (key.endsWith("-bumper")) wide = "Include the bumper corner, the nearest wheel and the adjoining panel in one photo.";
  if (key.endsWith("-whole")) wide = "Step back until both bumper corners fit in the frame.";
  if (key.endsWith("-handle")) wide = "Show the whole door with its handle, so we can see whether the scratch extends onto the door skin.";
  if (key.endsWith("-a-pillar")) wide = "Show the front pillar beside the windscreen, with the edge of the front door in frame.";
  if (key.endsWith("-b-pillar")) wide = "Show the centre pillar between the front and rear doors, including both window edges.";
  if (key.endsWith("-c-pillar")) wide = "Show the rear pillar beside the rear side window, including the window edge.";
  if (key.endsWith("-mirror")) wide = "Show the cap, the mirror housing and where the mirror joins the door.";
  if (key.endsWith("-flare") || key.endsWith("-arch")) wide = "Show the entire wheel opening, including the painted panel and the edge of the separate trim.";
  return [
    { id: "wide", name: "Show the part in context", tip: `${wide} Use even daylight.` },
    { id: "close", name: "Show the damage up close", tip: "Keep both ends of the mark in the frame. Tap the damage on your phone screen to focus." },
    ...(damage === "scratch" ? [] : [{ id: "angle", name: "Add an angled photo", tip: "Move to one side so the shape of the surface catches the light." }]),
  ];
}
