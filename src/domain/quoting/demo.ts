// Sample technician offers for the investor demo (SKYCAR_ENV=demo only). Nothing here is a real
// technician, review, price or booking, and nothing is sent or saved outside the page.

import { formatRange } from "./estimate.ts";

export type DemoLine = Readonly<{ label: string; detail: string; cents: number | null }>;
export type DemoJob = Readonly<{
  vehicle: string;
  lines: readonly DemoLine[];
  /** All-in customer range in cents, or null when a technician has to price the job. */
  low_cents: number | null;
  high_cents: number | null;
}>;
export type DemoOffer = Readonly<{
  id: string; name: string; level: string; rating: string; reviews: number; jobs: number;
  available: string; about: string; review: string; cents: number; reason: string;
}>;

const CREW = [
  { id: "alex", name: "Alex Morgan", level: "Qualified technician", rating: "4.8", reviews: 97, jobs: 186, available: "Tomorrow", about: "Bumper corners and small scratches, done at your home or work.", review: "“On time, and the bumper looks new.”" },
  { id: "jamie", name: "Jamie Chen", level: "Senior technician", rating: "4.9", reviews: 246, jobs: 514, available: "In 2 days", about: "Colour matching on metallic and pearl paint.", review: "“You can't tell which door was painted.”" },
  { id: "taylor", name: "Taylor Reed", level: "Master technician", rating: "5.0", reviews: 388, jobs: 936, available: "In 4 days", about: "Larger repairs across several panels.", review: "“Careful work and clear updates.”" },
] as const;

const FIXED_REASON = "Confirms the listed price.";
const RANGE_REASONS = ["Confirms the low end: the marks look light.", "Mid-range: allows extra time for colour matching.", "Top of the range: blends the paint into the next panel."];
const UNPRICED_REASON = "Sample figure only. A technician would price this from your photos.";
// Shown only when no part of the job has an estimate, so the demo can continue.
const UNPRICED_CENTS = [38000, 42000, 46000];

const toFiveDollars = (value: number) => Math.round(value / 500) * 500;

/** Three sample offers inside the estimate range, cheapest first. */
export function sampleOffers(job: Pick<DemoJob, "low_cents" | "high_cents">): readonly DemoOffer[] {
  const { low_cents: low, high_cents: high } = job;
  return CREW.map((person, index) => {
    if (low === null || high === null) return { ...person, cents: UNPRICED_CENTS[index], reason: UNPRICED_REASON };
    if (low === high) return { ...person, cents: low, reason: FIXED_REASON };
    const cents = Math.min(high, Math.max(low, toFiveDollars(low + ((high - low) * index) / 2)));
    return { ...person, cents, reason: RANGE_REASONS[index] };
  });
}

export const DEMO_SLOTS = ["8:30 am", "10:30 am", "1:00 pm", "3:00 pm"] as const;

/** Tomorrow in Adelaide as YYYY-MM-DD, the first date a customer can pick. */
export function firstDemoDate(now = new Date()) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Adelaide", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export const formatDemoDate = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export const formatCents = (value: number) => formatRange(value, value);

// The front-right Subaru repair from Marcel's demo: one bumper, and three choices for a small guard scratch.
export const REPAIR_CHOICES = [
  { id: "bumper", name: "Bumper only", detail: "Leave the guard scratch as it is.", saving: null },
  { id: "brush", name: "Add brush touch", detail: "Paint the small edge by hand. The mark can still show up close.", saving: "Save A$250 compared with repainting the guard" },
  { id: "paint", name: "Repaint the guard", detail: "Prepare, mask and paint the whole guard for an even finish.", saving: "Includes A$50 off for doing both together" },
] as const;
export type RepairChoice = (typeof REPAIR_CHOICES)[number]["id"];

export function repairExampleJob(choice: RepairChoice): DemoJob {
  const bumper: DemoLine = { label: "Front right bumper", detail: "Repair and paint", cents: 45000 };
  const extra: Record<RepairChoice, DemoLine[]> = {
    bumper: [],
    brush: [{ label: "Front right guard", detail: "Brush touch on the lower edge", cents: 5000 }],
    paint: [{ label: "Front right guard", detail: "Prepare, mask and repaint", cents: 35000 }, { label: "Combined booking discount", detail: "Both panels painted together", cents: -5000 }],
  };
  const lines = [bumper, ...extra[choice]];
  const total = lines.reduce((sum, line) => sum + (line.cents ?? 0), 0);
  return { vehicle: "Subaru · Front right", lines, low_cents: total, high_cents: total };
}

/** Where the real repair photos are published. They show a customer's car, so they are never kept in GitHub. */
export function repairPhotoBase(value: string | undefined) {
  try {
    const url = new URL(value?.trim() || "https://skycar.au");
    return url.protocol === "https:" ? url.href.replace(/\/$/, "") : null;
  } catch { return null; }
}
