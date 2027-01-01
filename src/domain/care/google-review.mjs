// Asking customers for a Google review of Skycar (docs/GOOGLE_REVIEWS.md, D-055).
// Google doesn't allow asking only happy customers, so nothing here may look at the stars someone gave.

const HOSTS = new Set(['g.page', 'search.google.com', 'maps.app.goo.gl', 'share.google']);

/**
 * The link Google gives a business for its reviews, from GOOGLE_REVIEW_URL. Null while it is blank or isn't Google's: then
 * nobody is asked.
 * @param {Record<string, string | undefined>} env
 */
export function googleReviewUrl(env) {
  try {
    const url = new URL(env.GOOGLE_REVIEW_URL?.trim() ?? '');
    return url.protocol === 'https:' && HOSTS.has(url.host) && !url.username && !url.password && url.pathname.length > 1 ? url.href : null;
  } catch { return null; }
}

/** Reminders only go out between 9 am and 6 pm in Adelaide. */
export function goodTimeToAsk(now = new Date()) {
  const hour = Number(new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', hour: 'numeric', hourCycle: 'h23' }).format(now));
  return hour >= 9 && hour < 18;
}
