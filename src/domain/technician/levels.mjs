// The three technician levels (docs/TECHNICIAN_LEVELS.md, D-048). The database decides the level, this file says it in words.

/** @param {Record<string, string | undefined>} env */
export const levelsOn = env => env.TECHNICIAN_LEVELS === 'on';

/** The perks that exist right now. One that is switched off is never promised.
 * @param {Record<string, string | undefined>} env @param {boolean} rush whether the 24-hour service is on */
export function livePerks(env, rush) {
  return { rush, instant: env.INSTANT_PAYOUTS === 'on' || (env.INSTANT_PAYOUTS === 'practice' && Boolean(env.STRIPE_SECRET_KEY?.startsWith('sk_test_'))) };
}

export const LEVEL_NAMES = Object.freeze(['Skycar Technician', 'Pro Technician', 'Top Technician']);

/** What a customer sees on a price. Nothing at the first level, so a new technician is never marked down.
 * @param {number | undefined} level */
export const levelLabel = level => level === 3 ? 'Top technician' : level === 2 ? 'Pro technician' : null;

/** @typedef {{ jobs: number, ratings: number, average: number }} Need
 * @typedef {{ level: 1 | 2 | 3, jobs: number, ratings: number, average: number | null, needs: [Need, Need], perks: { rush: boolean, instant: boolean } }} OwnLevel */

const count = value => Number.isSafeInteger(value) && value >= 0;
const stars = value => typeof value === 'number' && value >= 1 && value <= 5;
/** @param {any} value @returns {OwnLevel} */
export function readOwnLevel(value) {
  const need = item => count(item?.jobs) && count(item.ratings) && stars(item.average);
  if (![1, 2, 3].includes(value?.level) || !count(value.jobs) || !count(value.ratings) || !(value.average === null || stars(value.average))
    || !Array.isArray(value.needs) || value.needs.length !== 2 || !value.needs.every(need)
    || typeof value.perks?.rush !== 'boolean' || typeof value.perks.instant !== 'boolean') throw new Error('Unsupported level response');
  return value;
}

const more = (left, one, many) => left === 1 ? `1 more ${one}` : `${left} more ${many}`;
/** What is still missing for the next level, in words. Empty at the top. @param {OwnLevel} own */
export function stillNeeded(own) {
  const need = own.needs[own.level - 1];
  if (!need) return [];
  return [
    own.jobs < need.jobs && more(need.jobs - own.jobs, 'finished job', 'finished jobs'),
    own.ratings < need.ratings && more(need.ratings - own.ratings, 'customer rating', 'customer ratings'),
    (own.average === null || own.average < need.average) && `an average of ${need.average.toFixed(1)} stars${own.average === null ? '' : ` (yours is ${own.average.toFixed(1)})`}`,
  ].filter(item => item !== false);
}

// Where the three levels sit on the bar. The first is a head start: being approved already counts.
export const STOPS = Object.freeze([12, 56, 100]);
/** How full the bar is, in percent. Finished jobs move it. It only touches the next level once that is reached. @param {OwnLevel} own */
export function barFill(own) {
  if (own.level === 3) return 100;
  const from = own.level === 1 ? 0 : own.needs[0].jobs, to = own.needs[own.level - 1].jobs;
  const part = to > from ? Math.min(.9, Math.max(0, (own.jobs - from) / (to - from))) : .9;
  return Math.round(STOPS[own.level - 1] + part * (STOPS[own.level] - STOPS[own.level - 1]));
}

/** What each level brings, lowest first. @param {OwnLevel['perks']} perks */
export function levelPerks(perks) {
  return [
    ['Jobs that match your work come straight to you', 'Customers see your rating and finished jobs'],
    ['Customers see “Pro technician” on your price'],
    ['Customers see “Top technician” on your price',
      ...(perks.rush ? ['You see 24-hour jobs before other technicians'] : []),
      ...(perks.instant ? ['One free instant payout a week'] : [])],
  ];
}

/** What a level takes, in words. @param {Need} need */
export const needWords = need => `${need.jobs} finished jobs, ${need.ratings} ratings and an average of ${need.average.toFixed(1)} stars`;
