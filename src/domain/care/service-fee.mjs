// Skycar's service fee is built into the quote the customer sees (#54). The technician enters what they
// want to receive; the customer total adds the fee on top, and is never changed afterwards.
// basisPoints: 1500 = 15%.
export const DEFAULT_FEE_BPS = 1500;

function bps(value) {
  const n = Number(value ?? DEFAULT_FEE_BPS);
  if (!Number.isInteger(n) || n < 0 || n > 5000) throw new Error('FEE_CONFIG_INVALID');
  return n;
}

// Technician's price -> the total the customer is quoted.
export function customerTotalCents(technicianCents, basisPoints) {
  if (!Number.isInteger(technicianCents) || technicianCents < 1) throw new Error('AMOUNT_INVALID');
  return Math.round(technicianCents * (10000 + bps(basisPoints)) / 10000);
}

// Customer total -> the technician's share (the inverse, to the nearest cent).
export function technicianShareCents(totalCents, basisPoints) {
  if (!Number.isInteger(totalCents) || totalCents < 1) throw new Error('AMOUNT_INVALID');
  return Math.round(totalCents * 10000 / (10000 + bps(basisPoints)));
}
