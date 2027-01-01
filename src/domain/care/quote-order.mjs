// The order a customer sees quotes in: the best-rated technicians nearby first (D-044, docs/JOB_DISPATCH.md). Never hides one.
const TYPICAL_STARS = 4.5; // what a technician counts as before they have ratings
const TYPICAL_WEIGHT = 5; // how many ratings it takes before their own count for more than that
const STARS_PER_KM = 0.01; // 10 km further away counts like a tenth of a star less
const MOST_KM = 50;

/**
 * @template {{ total_price_cents: number, distance_km?: number, technician?: { rating_average: number | null, rating_count: number } }} Q
 * @param {readonly Q[]} quotes
 * @returns {Q[]}
 */
export function orderQuotes(quotes) {
  const known = quotes.flatMap(quote => quote.distance_km ?? []);
  // An unknown distance counts as the average of the others, so it neither helps nor hurts.
  const usual = known.length ? known.reduce((sum, km) => sum + km, 0) / known.length : 0;
  const score = (/** @type {Q} */ quote) => {
    const count = quote.technician?.rating_count ?? 0, average = quote.technician?.rating_average ?? TYPICAL_STARS;
    return (average * count + TYPICAL_STARS * TYPICAL_WEIGHT) / (count + TYPICAL_WEIGHT) - Math.min(quote.distance_km ?? usual, MOST_KM) * STARS_PER_KM;
  };
  const scores = new Map(quotes.map(quote => [quote, score(quote)]));
  return [...quotes].sort((a, b) => /** @type {number} */ (scores.get(b)) - /** @type {number} */ (scores.get(a)) || a.total_price_cents - b.total_price_cents);
}
