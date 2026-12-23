// What the AI quoting service saw in one photo (docs/contracts/ai-quoting-service.md, "Photo check").
// The service's answer is checked here before anyone sees it.

export const MARK_KINDS = ["scratch", "dent", "scratch_and_dent", "crack", "chip", "rust"] as const;
export const RETAKE_REASONS = ["too_blurry", "too_dark", "too_far", "wrong_subject"] as const;
type MarkKind = (typeof MARK_KINDS)[number];
type RetakeReason = (typeof RETAKE_REASONS)[number];

/** An oval, as shares of the upright photo's width (cx, rx) and height (cy, ry). */
export type Ring = Readonly<{ cx: number; cy: number; rx: number; ry: number }>;
export type PhotoMark = Readonly<{ ring: Ring; kind: MarkKind; sure: boolean; similar_jobs: number }>;
export type PhotoScan = Readonly<{ status: "found" | "none_found" | "retake"; retake_reason: RetakeReason | null; marks: readonly PhotoMark[] }>;

/** A past-job match says too little below this many jobs. */
const MIN_SIMILAR_JOBS = 3;
const MAX_MARKS = 5;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const oneOf = <T extends string>(values: readonly T[], value: unknown): value is T => (values as readonly unknown[]).includes(value);
const within = (value: unknown, low: number, high: number): value is number => typeof value === "number" && value >= low && value <= high;

function readMark(value: unknown): PhotoMark {
  if (!isRecord(value) || !isRecord(value.ring) || !isRecord(value.similar)) throw new Error("Photo check mark is not readable");
  const { cx, cy, rx, ry } = value.ring, jobs = value.similar.jobs;
  if (!within(cx, 0, 1) || !within(cy, 0, 1) || !within(rx, 0.001, 1.5) || !within(ry, 0.001, 1.5)) throw new Error("Photo check ring is out of range");
  if (!oneOf(MARK_KINDS, value.kind) || typeof value.sure !== "boolean" || !Number.isInteger(jobs) || !within(jobs, 0, 1000)) throw new Error("Photo check mark is not readable");
  return { ring: { cx, cy, rx, ry }, kind: value.kind, sure: value.sure, similar_jobs: jobs };
}

/**
 * Checks the service's answer and keeps only what a customer may see. Past jobs' prices are left out:
 * they are before Skycar's fee and GST, so they would not match the estimate on the same screen.
 */
export function readServiceScan(body: unknown): PhotoScan {
  if (!isRecord(body) || !Array.isArray(body.marks) || body.marks.length > MAX_MARKS) throw new Error("Photo check answer is not readable");
  const marks = body.marks.map(readMark);
  if (body.status === "found" && marks.length) return { status: "found", retake_reason: null, marks };
  if (body.status === "none_found" && !marks.length) return { status: "none_found", retake_reason: null, marks };
  if (body.status === "retake" && !marks.length && oneOf(RETAKE_REASONS, body.retake_reason)) return { status: "retake", retake_reason: body.retake_reason, marks };
  throw new Error("Photo check answer does not add up");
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
