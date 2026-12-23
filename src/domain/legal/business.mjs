// Business details shown on the legal pages. They come from hosting settings so the owner confirms
// them once, and nothing is invented when they are missing.

const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];

/** An ABN as "12 345 678 901", or null when it fails the official check-digit test. */
export function readAbn(value) {
  const digits = String(value ?? '').replace(/\s/g, '');
  if (!/^[1-9]\d{10}$/.test(digits)) return null;
  const sum = ABN_WEIGHTS.reduce((total, weight, index) => total + weight * (Number(digits[index]) - (index === 0 ? 1 : 0)), 0);
  return sum % 89 === 0 ? digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4') : null;
}

/** A real calendar date as YYYY-MM-DD, or null. */
export function readEffectiveDate(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text) ? text : null;
}

/**
 * The pages stay marked as a draft until the owner has set all three values.
 * @param {Record<string, string | undefined>} env
 */
export function readBusiness(env) {
  const legalName = env.SKYCAR_LEGAL_NAME?.trim().slice(0, 120) || null;
  const address = env.SKYCAR_BUSINESS_ADDRESS?.trim().slice(0, 200) || null;
  const abn = readAbn(env.SKYCAR_ABN);
  const effectiveDate = readEffectiveDate(env.SKYCAR_LEGAL_EFFECTIVE_DATE);
  return { legalName, address, abn, effectiveDate, draft: !legalName || !abn || !effectiveDate };
}
