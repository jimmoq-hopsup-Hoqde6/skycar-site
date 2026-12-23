// What Skycar promises after a job (D-017): a satisfaction guarantee on every service, and a workmanship warranty on
// scratch and dent repairs. The database works out the end dates (care_aftercare); these numbers are the wording.
import { readBusiness } from '../legal/business.mjs';

export const GUARANTEE_DAYS = 7;
export const WARRANTY_YEARS = 2;

/**
 * The warranty stays hidden until it is switched on, and until the business giving it can be named with an address,
 * which Australian law requires in a written warranty.
 * @param {Record<string, string | undefined>} env
 */
export function warrantyOffered(env) {
  const { legalName, address } = readBusiness(env);
  return env.FEATURE_REPAIR_WARRANTY === 'true' && !!legalName && !!address;
}

const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

/** @returns {{ guarantee_until: string, warranty_until: string | null } | null} null when unknown or not covered */
export function readAftercare(value) {
  if (value === null || typeof value !== 'object' || !instant(value.guarantee_until)) return null;
  return { guarantee_until: value.guarantee_until, warranty_until: instant(value.warranty_until) ? value.warranty_until : null };
}

/** Which promise covers a finished job at this moment. */
export function aftercareCover(aftercare, now) {
  if (now < Date.parse(aftercare.guarantee_until)) return 'guarantee';
  return aftercare.warranty_until && now < Date.parse(aftercare.warranty_until) ? 'warranty' : 'ended';
}
