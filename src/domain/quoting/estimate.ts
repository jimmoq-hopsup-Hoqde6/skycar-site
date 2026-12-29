// Preliminary AI estimate for the customer quote screen (#205, #203).
//
// The AI quoting service is a separate service (see docs/contracts/ai-quoting-service.md). The app
// sends it the selected damage and receives a price range. This file holds the request and response
// formats the app accepts, and a clearly labelled preview stand-in used only outside production
// while the service is not connected.

import { FAMILIES, areaName, isPart, parentPart } from "./panels.ts";
import { careJobPrice } from "../care/pricing.mjs";

export const DAMAGE_TYPES = ["scratch", "dent", "unsure"] as const;
export type Damage = (typeof DAMAGE_TYPES)[number];
export type QuoteArea = Readonly<{ panel: string; parts: readonly string[]; damage: Damage; photos: number; /** What the AI saw in the photos, sealed by the server (photo-checks.ts). */ checks?: readonly string[]; /** No photo shows this panel clearly, so a technician prices it (panelUnclear in photo-scan.ts). */ unclear?: true }>;
export type EstimateRequest = Readonly<{ areas: readonly QuoteArea[] }>;

export type EstimateLine = Readonly<{ panel: string; label: string; low_cents: number | null; high_cents: number | null; note: string | null }>;
export type Estimate = Readonly<{
  status: "estimated" | "needs_review";
  currency: "AUD";
  low_cents: number | null;
  high_cents: number | null;
  lines: readonly EstimateLine[];
  pricing_version: string;
  estimate_id: string | null;
  /** "service" when the separate AI quoting service answered, "preview" for the stand-in. */
  source: "service" | "preview";
  preliminary: true;
  /**
   * "technician" while figures are the technician's price before GST (what the service and preview return).
   * "customer_total" once Skycar's 15% service fee and GST are added (D-011): the only form customers see.
   */
  basis: "technician" | "customer_total";
}>;

/** Session storage key the quote screen uses to hand the selected damage to the repair request form. */
export const QUOTE_HANDOFF_KEY = "skycar-quote.handoff.v1";

export const MAX_AREAS = 12;
export const MAX_PHOTOS_PER_AREA = 3;
const MAX_CHECK = 1_200;
const MAX_CENTS = 10_000_000;

export class EstimateInputError extends Error {
  constructor() { super("Unsupported estimate request"); }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Validates what the quote screen sends. Panel keys, damage type, photo counts and sealed photo checks: no photos or personal details. */
export function readEstimateRequest(body: unknown): EstimateRequest {
  if (!isRecord(body) || !Array.isArray(body.areas) || body.areas.length < 1 || body.areas.length > MAX_AREAS) throw new EstimateInputError();
  const areas = body.areas.map(area => {
    if (!isRecord(area) || typeof area.panel !== "string" || !isPart(area.panel) || parentPart(area.panel) !== area.panel) throw new EstimateInputError();
    if (!Array.isArray(area.parts) || area.parts.length < 1) throw new EstimateInputError();
    const allowed = FAMILIES.get(area.panel) ?? [area.panel];
    const parts = [...new Set(area.parts)];
    if (parts.length !== area.parts.length || !parts.every(part => typeof part === "string" && allowed.includes(part))) throw new EstimateInputError();
    if (!DAMAGE_TYPES.includes(area.damage as Damage)) throw new EstimateInputError();
    if (!Number.isSafeInteger(area.photos) || (area.photos as number) < 1 || (area.photos as number) > MAX_PHOTOS_PER_AREA) throw new EstimateInputError();
    const checks = area.checks ?? [];
    if (!Array.isArray(checks) || checks.length > MAX_PHOTOS_PER_AREA || !checks.every(check => typeof check === "string" && check.length <= MAX_CHECK)) throw new EstimateInputError();
    return { panel: area.panel, parts: parts as string[], damage: area.damage as Damage, photos: area.photos as number, ...(checks.length ? { checks } : {}), ...(area.unclear === true ? { unclear: true as const } : {}) };
  });
  return { areas };
}

const cents = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= MAX_CENTS;
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max;

/** Validates the AI quoting service's answer. Anything unexpected is rejected rather than shown to customers. */
export function readServiceEstimate(body: unknown, request: EstimateRequest): Estimate {
  const fail = () => { throw new Error("Unsupported AI quoting service response"); };
  if (!isRecord(body)) return fail();
  if (body.status !== "estimated" && body.status !== "needs_review") return fail();
  if (body.currency !== "AUD" || !text(body.pricing_version, 64)) return fail();
  if (body.estimate_id !== undefined && body.estimate_id !== null && !text(body.estimate_id, 128)) return fail();
  const priced = body.status === "estimated" || body.low_cents !== null;
  if (priced && (!cents(body.low_cents) || !cents(body.high_cents) || body.low_cents > body.high_cents)) return fail();
  if (!priced && body.high_cents !== null) return fail();
  if (!Array.isArray(body.lines) || body.lines.length > MAX_AREAS * 4) return fail();
  const panels = new Set(request.areas.map(area => area.panel));
  const lines = body.lines.map(line => {
    if (!isRecord(line) || typeof line.panel !== "string" || !panels.has(line.panel) || !text(line.label, 120)) return fail();
    const linePriced = line.low_cents !== null;
    if (linePriced && (!cents(line.low_cents) || !cents(line.high_cents) || line.low_cents > line.high_cents)) return fail();
    if (!linePriced && line.high_cents !== null) return fail();
    if (line.note !== undefined && line.note !== null && !text(line.note, 200)) return fail();
    return { panel: line.panel, label: line.label, low_cents: line.low_cents as number | null, high_cents: line.high_cents as number | null, note: (line.note as string | undefined) ?? null };
  });
  return {
    status: body.status, currency: "AUD",
    low_cents: priced ? body.low_cents as number : null, high_cents: priced ? body.high_cents as number : null,
    lines, pricing_version: body.pricing_version, estimate_id: (body.estimate_id as string | undefined) ?? null,
    source: "service", preliminary: true, basis: "technician",
  };
}

/**
 * Prices only the panels a photo shows. A panel nobody can recognise in the photos gets no figure, because a guess on the
 * wrong panel looks like a real price: a technician prices it instead.
 */
export async function estimateClearPanels(request: EstimateRequest, price: (request: EstimateRequest) => Promise<Estimate>): Promise<Estimate> {
  const clear = request.areas.filter(area => !area.unclear), unclear = request.areas.filter(area => area.unclear && !clear.some(other => other.panel === area.panel));
  if (!unclear.length) return price({ areas: clear });
  const priced = clear.length ? await price({ areas: clear }) : null;
  const lines = [...new Map(unclear.map(area => [area.panel, area])).values()].map(area => ({
    panel: area.panel, label: areaName(area.panel, area.parts), low_cents: null, high_cents: null, note: "The photos don’t show this panel clearly. A technician will price it.",
  }));
  return {
    status: "needs_review", currency: "AUD", low_cents: priced?.low_cents ?? null, high_cents: priced?.high_cents ?? null,
    lines: [...(priced?.lines ?? []), ...lines], pricing_version: priced?.pricing_version ?? "not-priced", estimate_id: priced?.estimate_id ?? null,
    source: priced?.source ?? "service", preliminary: true, basis: "technician",
  };
}

const customerCents = (technicianCents: number | null) =>
  technicianCents === null ? null : technicianCents === 0 ? 0 : careJobPrice(technicianCents).total_cents;

/**
 * Turns a technician-price estimate into the all-in figure a customer would pay: the technician's price,
 * plus Skycar's 15% service fee, plus GST on the whole (D-011, same maths as the booking card). The total
 * range is converted from the technician totals, so it matches what the booking card would show.
 */
export function customerEstimate(estimate: Estimate): Estimate {
  if (estimate.basis === "customer_total") return estimate;
  return {
    ...estimate,
    low_cents: customerCents(estimate.low_cents),
    high_cents: customerCents(estimate.high_cents),
    lines: estimate.lines.map(line => ({ ...line, low_cents: customerCents(line.low_cents), high_cents: customerCents(line.high_cents) })),
    basis: "customer_total",
  };
}

// ---------------------------------------------------------------------------------------------
// Preview stand-in. Not the AI. Used only when the AI quoting service is not configured and the
// app is not running in production. Figures are Marcel's typical 2026 quotes as he sends them to
// customers, which include GST (his quote emails say so). They are turned into the technician's
// price before GST here, and customerEstimate then adds the service fee and GST before display;
// parts with no figure are left for a technician to price instead of guessing.

export const PREVIEW_PRICING_VERSION = "preview-2026-12-exgst";
/** A GST-inclusive dollar figure as quoted, in cents before GST (divide by 1.1, whole cents). */
const exGst = (dollarsIncGst: number) => Math.round((dollarsIncGst * 100 * 10) / 11);
const dollars = (low: number, high: number) => [exGst(low), exGst(high)] as const;
const PREVIEW_RANGES: Record<string, Record<Damage, readonly [number, number]>> = {
  bumper: { scratch: dollars(420, 550), dent: dollars(420, 550), unsure: dollars(420, 550) },
  // A door scratch always means a full door repaint, so a dent adds little.
  door: { scratch: dollars(600, 700), dent: dollars(600, 750), unsure: dollars(600, 750) },
  guard: { scratch: dollars(425, 525), dent: dollars(600, 700), unsure: dollars(425, 700) },
  quarter: { scratch: dollars(600, 700), dent: dollars(700, 800), unsure: dollars(600, 800) },
};
/** Each extra panel on the same job adds about A$300–500. */
export const PREVIEW_EXTRA_PANEL = dollars(300, 500);

function previewKind(area: QuoteArea) {
  const main = area.panel;
  if (!area.parts.includes(main)) return null; // e.g. a handle or mirror cap on its own
  if (main.endsWith("-bumper") || main.endsWith("-whole")) return "bumper";
  if (main.endsWith("-front-door") || main.endsWith("-rear-door")) return "door";
  if (main.endsWith("-guard")) return "guard";
  if (main.endsWith("-quarter")) return "quarter";
  return null;
}

export function previewEstimate(request: EstimateRequest): Estimate {
  const priced = request.areas
    .map(area => ({ area, range: previewKind(area) ? PREVIEW_RANGES[previewKind(area)!][area.damage] : null }))
    .sort((a, b) => (b.range?.[1] ?? -1) - (a.range?.[1] ?? -1));
  let first = true, low = 0, high = 0, unpriced = 0;
  const lines: EstimateLine[] = priced.map(({ area, range }) => {
    const label = areaName(area.panel, area.parts);
    if (!range) { unpriced++; return { panel: area.panel, label, low_cents: null, high_cents: null, note: "A technician will price this part." }; }
    const [l, h] = first ? range : PREVIEW_EXTRA_PANEL;
    const note = first ? null : "Extra panel on the same job";
    first = false; low += l; high += h;
    return { panel: area.panel, label, low_cents: l, high_cents: h, note };
  });
  const anyPriced = !first;
  return {
    status: unpriced ? "needs_review" : "estimated", currency: "AUD",
    low_cents: anyPriced ? low : null, high_cents: anyPriced ? high : null,
    lines, pricing_version: PREVIEW_PRICING_VERSION, estimate_id: null, source: "preview", preliminary: true, basis: "technician",
  };
}

export function formatRange(lowCents: number, highCents: number) {
  const dollarsText = (value: number) => `A$${Math.round(value / 100).toLocaleString("en-AU")}`;
  return lowCents === highCents ? dollarsText(lowCents) : `${dollarsText(lowCents)}–${Math.round(highCents / 100).toLocaleString("en-AU")}`;
}
