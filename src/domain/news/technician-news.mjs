// News from Skycar to its technicians (docs/TECHNICIAN_NEWS.md).

/** @typedef {'update' | 'product' | 'discount' | 'spotlight' | 'milestone'} NewsKind */
/** @typedef {'all' | 'repair' | 'cleaning'} NewsAudience */

export const NEWS_KINDS = Object.freeze({ update: 'Skycar update', product: 'New product', discount: 'Discount', spotlight: 'Technician spotlight', milestone: 'Milestone' });
/** The two trades Marcel wants kept apart, named as in a technician's services. */
export const NEWS_TRADES = Object.freeze({ repair: 'Scratch and dent repair', cleaning: 'Cleaning and detailing' });
/** Where a post is for: each capital with its whole state, so a country technician isn't left out. The database finds a technician's own from their postcodes. */
export const NEWS_AREAS = Object.freeze({ SA: 'Adelaide and SA', VIC: 'Melbourne and VIC', NSW: 'Sydney and NSW', QLD: 'Brisbane and QLD', WA: 'Perth and WA', TAS: 'Hobart and TAS', ACT: 'Canberra and ACT', NT: 'Darwin and NT' });
export const NEWS_LIMITS = Object.freeze({ title: 100, body: 1500, link: 500 });
const RECENT_MS = 30 * 86_400_000;

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const between = (value, low, high) => typeof value === 'string' && value.trim().length >= low && value.trim().length <= high;
const isDay = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/** No areas means everywhere. */
const areasFit = value => Array.isArray(value) && new Set(value).size === value.length && value.every(id => typeof id === 'string' && Object.hasOwn(NEWS_AREAS, id));
/** "Adelaide and SA, Melbourne and VIC", or "Everywhere". @param {string[]} areas */
export const areaNames = areas => areas.length ? areas.map(id => NEWS_AREAS[/** @type {keyof typeof NEWS_AREAS} */ (id)]).join(', ') : 'Everywhere';

/** An https address, or null. "supplier.com.au" gets its https:// added. @param {string} value */
export function newsLink(value) {
  const text = value.trim();
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    return url.protocol === 'https:' && url.hostname.includes('.') && !url.username && !url.password && url.href.length <= NEWS_LIMITS.link ? url.href : null;
  } catch { return null; }
}

/**
 * What staff typed, ready to save, or what is wrong with it.
 * @param {any} input
 */
export function checkPost(input) {
  /** @type {Record<string, string>} */
  const errors = {};
  if (!Object.hasOwn(NEWS_KINDS, input.kind)) errors.kind = 'Choose what kind of news it is.';
  if (input.audience !== 'all' && !Object.hasOwn(NEWS_TRADES, input.audience)) errors.audience = 'Choose who it is for.';
  if (!areasFit(input.areas)) errors.areas = 'Choose where it is for.';
  if (!between(input.title, 3, NEWS_LIMITS.title)) errors.title = `Write a heading of 3 to ${NEWS_LIMITS.title} letters.`;
  if (!between(input.body, 3, NEWS_LIMITS.body)) errors.body = `Write your news in 3 to ${NEWS_LIMITS.body} letters.`;
  const wantsLink = typeof input.link === 'string' && input.link.trim() !== '';
  const link = wantsLink ? newsLink(input.link) : null;
  if ((wantsLink && !link) || !(input.link === null || typeof input.link === 'string')) errors.link = 'Check the web address. It should look like supplier.com.au';
  if (!(input.ends_on === null || isDay(input.ends_on))) errors.ends_on = 'Choose a day from the calendar.';
  if (Object.keys(errors).length) return { errors, post: null };
  return { errors, post: { kind: input.kind, audience: input.audience, areas: input.areas, title: input.title.trim(), body: input.body.trim(), link, ends_on: input.ends_on } };
}

/** @param {any} value */
export function readPosts(value) {
  if (!Array.isArray(value)) throw new Error('Unsupported news');
  return value.map(item => {
    if (!object(item) || typeof item.id !== 'string' || !Object.hasOwn(NEWS_KINDS, item.kind) || !(item.audience === 'all' || Object.hasOwn(NEWS_TRADES, item.audience)) || !areasFit(item.areas)
      || typeof item.title !== 'string' || typeof item.body !== 'string' || !(item.link === null || (typeof item.link === 'string' && item.link.startsWith('https://')))
      || !(item.ends_on === null || isDay(item.ends_on)) || !Number.isFinite(Date.parse(item.published_at))) throw new Error('Unsupported news');
    return {
      id: /** @type {string} */ (item.id), kind: /** @type {NewsKind} */ (item.kind), audience: /** @type {NewsAudience} */ (item.audience),
      areas: /** @type {(keyof typeof NEWS_AREAS)[]} */ (item.areas),
      title: /** @type {string} */ (item.title), body: /** @type {string} */ (item.body), link: /** @type {string | null} */ (item.link),
      ends_on: /** @type {string | null} */ (item.ends_on), published_at: /** @type {string} */ (item.published_at),
    };
  });
}

/** @param {any} value */
export function readTechnicianNews(value) {
  if (!object(value) || !Array.isArray(value.services) || !value.services.length || !value.services.every(name => Object.hasOwn(NEWS_TRADES, name))) throw new Error('Unsupported news');
  return { services: /** @type {('repair' | 'cleaning')[]} */ (value.services), posts: readPosts(value.posts) };
}

/** The filter a technician starts on: their own trade, or everything when they do both. @param {string[]} services @returns {NewsAudience} */
export const startingFilter = services => services.length === 1 ? /** @type {NewsAudience} */ (services[0]) : 'all';

/** News for everyone always shows, whichever trade is chosen. @template {{ audience: string }} T @param {T[]} posts @param {string} filter */
export const newsFor = (posts, filter) => filter === 'all' ? posts : posts.filter(post => post.audience === 'all' || post.audience === filter);

/** Published since this phone last opened the news. Without an earlier visit, only the last 30 days count. @param {{ published_at: string }} post @param {string | null} seen */
export const isNew = (post, seen, now = Date.now()) => Date.parse(post.published_at) > (seen && Number.isFinite(Date.parse(seen)) ? Date.parse(seen) : now - RECENT_MS);
