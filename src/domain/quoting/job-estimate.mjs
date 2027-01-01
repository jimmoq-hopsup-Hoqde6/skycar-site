// The preliminary AI estimate as an invited technician sees it (#203): their own price before GST.
const cents = value => value === null || (Number.isSafeInteger(value) && value >= 0 && value <= 10_000_000);
const range = value => cents(value.low_cents) && cents(value.high_cents) && (value.low_cents === null) === (value.high_cents === null) && (value.low_cents ?? 0) <= (value.high_cents ?? 0);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;

export const MIN_REASON = 5;
export const MAX_REASON = 500;

/** The words a request was sent with, without the AI's price at the end. Once a job is booked, the technician only sees what they're paid (D-060). */
export const withoutEstimate = value => value.replace(/\s*\b(?:AI|Preliminary) estimate A?\$\d[^]*?(?:\.(?=\s|$)|$)/g, '').trim();

/** Main reason for a different price. Only the code reaches the quoting service (#204), never the technician's own words. */
export const PRICE_REASONS = Object.freeze({
  more_damage: 'Worse than selected',
  less_damage: 'Smaller than selected',
  more_panels: 'More panels need work',
  different_repair: 'Different repair method',
  paint_or_parts: 'Special paint or new parts',
  other: 'Something else',
});
export const isPriceReason = value => typeof value === 'string' && Object.hasOwn(PRICE_REASONS, value);
export const isReasonText = value => typeof value === 'string' && value.trim().length >= MIN_REASON && value.trim().length <= MAX_REASON;

/** More than this far over the top of the range counts as far above the estimate (D-021). */
export const FAR_ABOVE_PERCENT = 25;
export const MIN_FAR_ABOVE_REASON = 30;

/** Keeps only what the technician needs. Throws when a stored estimate is not in the expected shape. */
export function readJobEstimate(value) {
  if (!object(value) || !['estimated', 'needs_review'].includes(value.status) || !['service', 'preview'].includes(value.source) || !range(value) ||
    !Array.isArray(value.lines) || value.lines.length < 1 || value.lines.length > 48 ||
    value.lines.some(line => !object(line) || !text(line.label, 200) || !range(line) || !(line.note === null || text(line.note, 200)))) throw new Error('Unsupported job estimate');
  return {
    status: value.status, source: value.source, low_cents: value.low_cents, high_cents: value.high_cents,
    lines: value.lines.map(({ panel, label, low_cents, high_cents, note }) => ({ ...(text(panel,80) ? { panel } : {}), label, low_cents, high_cents, note })),
  };
}

/** A complete estimate covers every selected area. A partial one is only a guide, so it can't be confirmed. */
export const isComplete = estimate => Boolean(estimate) && estimate.status === 'estimated' && estimate.low_cents !== null;

/** Starting price for the quote form: the middle of the range, to the whole dollar. */
export const suggestedPriceCents = estimate => isComplete(estimate) ? Math.round((estimate.low_cents + estimate.high_cents) / 200) * 100 : null;

/** A price inside the range confirms the estimate. Outside it, the technician says why. */
export function estimateDecision(estimate, priceCents) {
  if (!isComplete(estimate)) return null;
  return priceCents >= estimate.low_cents && priceCents <= estimate.high_cents ? 'confirmed' : 'changed';
}

/** The highest price, before GST, that is not far above the estimate. Null without a complete estimate. */
export const farAboveLimitCents = estimate => isComplete(estimate) ? Math.floor(estimate.high_cents * (100 + FAR_ABOVE_PERCENT) / 100) : null;
export function isFarAbove(estimate, priceCents) {
  const limit = farAboveLimitCents(estimate);
  return limit !== null && priceCents > limit;
}

/** Null when the price can be sent. There is no price limit: a price far above the estimate only needs a fuller explanation. */
export function missingReason(estimate, priceCents, reason) {
  if (estimateDecision(estimate, priceCents) !== 'changed') return null;
  if (!reason) return 'ESTIMATE_REASON_REQUIRED';
  return isFarAbove(estimate, priceCents) && reason.trim().length < MIN_FAR_ABOVE_REASON ? 'ESTIMATE_REASON_TOO_SHORT' : null;
}
