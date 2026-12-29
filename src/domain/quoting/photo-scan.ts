// What the AI quoting service saw in one photo (docs/contracts/ai-quoting-service.md, "Photo check").
// The service's answer is checked here before anyone sees it.

export const MARK_KINDS = ["scratch", "dent", "scratch_and_dent", "crack", "chip", "rust"] as const;
export const RETAKE_REASONS = ["too_blurry", "too_dark", "too_far", "wrong_subject"] as const;
export const MARK_SIZES = ["under_5cm", "5_to_15cm", "15_to_40cm", "over_40cm"] as const;
export const MARK_PAINT = ["not_broken", "surface_only", "through_paint"] as const;
export const MARK_PLACES = ["flat", "edge_or_crease"] as const;
type MarkKind = (typeof MARK_KINDS)[number];
type RetakeReason = (typeof RETAKE_REASONS)[number];

/** An oval, as shares of the upright photo's width (cx, rx) and height (cy, ry). */
export type Ring = Readonly<{ cx: number; cy: number; rx: number; ry: number }>;
/** A mark as technicians see it. Past jobs' prices are the technician's price before GST. */
export type JobMark = Readonly<{
  ring: Ring; kind: MarkKind; size: (typeof MARK_SIZES)[number]; paint: (typeof MARK_PAINT)[number]; place: (typeof MARK_PLACES)[number]; sure: boolean;
  similar: Readonly<{ jobs: number; low_cents: number | null; high_cents: number | null }>;
}>;
export type JobPhotoCheck = Readonly<{ slot: number; label: string; marks: readonly JobMark[] }>;
export type ServiceScan = Readonly<{ status: "found" | "none_found" | "retake"; retake_reason: RetakeReason | null; marks: readonly JobMark[]; detected_panel?: string | null; scan_version: string }>;
/** A mark as customers see it. */
export type PhotoMark = Readonly<{ ring: Ring; kind: MarkKind; sure: boolean; similar_jobs: number }>;
export type PhotoScan = Readonly<{ status: "found" | "none_found" | "retake"; retake_reason: RetakeReason | null; marks: readonly PhotoMark[] }>;

/** A past-job match says too little below this many jobs. */
const MIN_SIMILAR_JOBS = 3;
const MAX_MARKS = 5;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const oneOf = <T extends string>(values: readonly T[], value: unknown): value is T => (values as readonly unknown[]).includes(value);
const within = (value: unknown, low: number, high: number): value is number => typeof value === "number" && value >= low && value <= high;

const cents = (value: unknown): value is number | null => value === null || (Number.isSafeInteger(value) && within(value, 0, 10_000_000));

function readMark(value: unknown): JobMark {
  if (!isRecord(value) || !isRecord(value.ring) || !isRecord(value.similar)) throw new Error("Photo check mark is not readable");
  const { cx, cy, rx, ry } = value.ring, { jobs, low_cents, high_cents } = value.similar, { kind, size, paint, place, sure } = value;
  if (!within(cx, 0, 1) || !within(cy, 0, 1) || !within(rx, 0.001, 1.5) || !within(ry, 0.001, 1.5)) throw new Error("Photo check ring is out of range");
  if (!oneOf(MARK_KINDS, kind) || !oneOf(MARK_SIZES, size) || !oneOf(MARK_PAINT, paint) || !oneOf(MARK_PLACES, place) || typeof sure !== "boolean") throw new Error("Photo check mark is not readable");
  if (!Number.isInteger(jobs) || !within(jobs, 0, 1000) || !cents(low_cents) || !cents(high_cents) || (low_cents === null) !== (high_cents === null) || (low_cents ?? 0) > (high_cents ?? 0)) throw new Error("Photo check past jobs are not readable");
  return { ring: { cx, cy, rx, ry }, kind, size, paint, place, sure, similar: { jobs, low_cents, high_cents } };
}

function readMarks(value: unknown): JobMark[] {
  if (!Array.isArray(value) || value.length > MAX_MARKS) throw new Error("Photo check answer is not readable");
  return value.map(readMark);
}

/** Checks the service's answer. Anything that doesn't add up is refused rather than drawn in the wrong place. */
export function readServiceScan(body: unknown): ServiceScan {
  if (!isRecord(body)) throw new Error("Photo check answer is not readable");
  const marks = readMarks(body.marks), { scan_version } = body;
  const detection = Object.hasOwn(body, "detected_panel") ? { detected_panel: typeof body.detected_panel === "string" ? body.detected_panel : null } : {};
  if (typeof scan_version !== "string" || !scan_version || scan_version.length > 60) throw new Error("Photo check version is missing");
  if (body.status === "found" && marks.length) return { ...detection, status: "found", retake_reason: null, marks, scan_version };
  if (body.status === "none_found" && !marks.length) return { ...detection, status: "none_found", retake_reason: null, marks, scan_version };
  if (body.status === "retake" && !marks.length && oneOf(RETAKE_REASONS, body.retake_reason)) return { ...detection, status: "retake", retake_reason: body.retake_reason, marks, scan_version };
  throw new Error("Photo check answer does not add up");
}

/**
 * Keeps only what a customer may see. Past jobs' prices are left out: they are before Skycar's fee and GST, so they
 * would not match the estimate on the same screen.
 */
export const customerScan = ({ status, retake_reason, marks }: ServiceScan): PhotoScan => ({
  status, retake_reason, marks: marks.map(({ ring, kind, sure, similar }) => ({ ring, kind, sure, similar_jobs: similar.jobs })),
});

/** The checks a technician sees with a job's photos. Every one must belong to a photo on the job. */
export function readJobPhotoChecks(value: unknown, slots: readonly number[]): JobPhotoCheck[] {
  if (!Array.isArray(value) || value.length > slots.length) throw new Error("Unsupported photo checks");
  const checks = value.map(item => {
    if (!isRecord(item) || typeof item.slot !== "number" || !slots.includes(item.slot) || typeof item.label !== "string" || !item.label || item.label.length > 100) throw new Error("Unsupported photo check");
    const marks = readMarks(item.marks);
    if (!marks.length) throw new Error("Unsupported photo check");
    return { slot: item.slot, label: item.label, marks };
  });
  if (new Set(checks.map(check => check.slot)).size !== checks.length) throw new Error("Unsupported photo checks");
  return checks;
}

const KIND_WORDS: Record<MarkKind, string> = {
  scratch: "scratch", dent: "dent", scratch_and_dent: "scratch and dent", crack: "crack", chip: "paint chip", rust: "rust",
};
const RETAKE_WORDS: Record<RetakeReason, string> = {
  too_blurry: "This photo looks blurry. A sharper one will help the technician.",
  too_dark: "This photo looks dark. One in better light will help the technician.",
  too_far: "The damage is hard to see from this far. Try a closer photo.",
  wrong_subject: "We couldn’t see this part of the car in the photo. Check that it shows the right area.",
};

/** One or two plain sentences for the customer. Never says more than the photo check knows. */
export function scanSummary(scan: PhotoScan): string {
  if (scan.status === "retake") return RETAKE_WORDS[scan.retake_reason!];
  if (scan.status === "none_found") return "We couldn’t spot the damage in this photo. You can keep it, or try a closer one.";
  const [first] = scan.marks;
  const found = scan.marks.length > 1 ? `We ringed ${scan.marks.length} marks.` : first.sure ? `We ringed a ${KIND_WORDS[first.kind]}.`.replace("a rust", "some rust") : `We ringed what might be a ${KIND_WORDS[first.kind]}.`.replace("a rust", "rust");
  const similar = Math.max(...scan.marks.map(mark => mark.similar_jobs));
  return similar >= MIN_SIMILAR_JOBS ? `${found} It’s similar to ${similar} past repairs.` : found;
}

const SIZE_WORDS: Record<JobMark["size"], string> = { under_5cm: "under 5 cm", "5_to_15cm": "5 to 15 cm", "15_to_40cm": "15 to 40 cm", over_40cm: "over 40 cm" };
const PAINT_WORDS: Record<JobMark["paint"], string> = { not_broken: "paint not broken", surface_only: "surface only", through_paint: "through the paint" };

/** What the AI thinks one mark is, in a repairer's words. */
export function markDetails({ kind, size, paint, place, sure }: JobMark): string {
  const name = KIND_WORDS[kind];
  return [sure ? name[0].toUpperCase() + name.slice(1) : `Possible ${name}`, `${SIZE_WORDS[size]}`, PAINT_WORDS[paint], ...(place === "edge_or_crease" ? ["on an edge or crease"] : [])].join(", ");
}

/** A photo's check as the quote screen holds it: unfinished and failed checks are words. */
export type HeldCheck = "checking" | "failed" | (PhotoScan & { detected_panel?: string | null }) | undefined;
export type PhotoRequest = Readonly<{ view: "wide" | "close"; /** The new photo takes the place of the one that can't be used. */ replaces: boolean; title: string; why: string; how: string }>;

const CLOSER = "Move in until the scratch or dent fills about half the picture, with both ends of it in the frame.";

/**
 * One clear photo of a panel is enough. Says which other view would help when it isn't, or null. Only one extra photo is
 * ever asked for, and a check that failed or is still running never holds the customer up: a technician looks at every photo.
 */
export function photoRequest(photos: Readonly<Record<string, { check?: HeldCheck } | undefined>>, panelName: string, wholePanelTip: string): PhotoRequest | null {
  const held = Object.entries(photos).filter(([, photo]) => photo);
  if (held.length !== 1) return null;
  const [view, photo] = held[0], check = photo!.check, current = view === "wide" ? "wide" : "close";
  if (typeof check !== "object") return null;
  const again = (why: string, how: string): PhotoRequest => ({ view: current, replaces: true, title: "Please take this photo again", why, how });
  const closer = (why: string): PhotoRequest => ({ view: "close", replaces: current === "close", title: "Add a close-up of the damage", why, how: CLOSER });
  if (check.status === "retake") switch (check.retake_reason) {
    case "too_blurry": return again("This photo is blurry.", "Hold the phone still and tap the damage on the screen to focus.");
    case "too_dark": return again("This photo is too dark.", "Take it in daylight, with the light behind you.");
    case "too_far": return closer("The damage is too small to see from this far away.");
    default: return again(`We can’t see the ${panelName} in this photo.`, wholePanelTip);
  }
  if (check.status === "none_found") return closer("We can’t see the damage in this photo.");
  // Null means the AI looked for the panel and couldn't tell. A photo that was never asked about its panel has no answer at all.
  if (check.detected_panel === null) return { view: "wide", replaces: false, title: "Step back for one more photo", why: "We can see the damage, but not which part of the car it’s on.", how: wholePanelTip };
  return check.marks.some(mark => mark.sure) ? null : closer("We can see a mark, but not clearly enough to say what it is.");
}

/**
 * True when the photo checks worked but none of them shows the chosen panel: the AI couldn't tell the panel, or saw
 * another part of the car. A price would then be a guess, so a technician prices the panel. A check that failed or never
 * finished says nothing about the panel, so it doesn't count.
 */
export function panelUnclear(checks: readonly HeldCheck[]): boolean {
  const finished = checks.filter(check => typeof check === "object");
  // A photo that wasn't asked about its panel was checked as the chosen one, and is refused when it shows something else.
  const shows = (check: Exclude<HeldCheck, string | undefined>) => check.status !== "retake" && check.detected_panel !== null;
  return finished.length > 0 && !finished.some(shows);
}
