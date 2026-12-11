// Care payment rules shared by the server paths that act on a confirmed booking (#54, D-012).

// Work may only start once the customer's payment is held by Skycar. `rows` is the result of the
// care_payment_summary database function (zero or one row).
export function paymentAllowsWorkStart(rows) {
  return Array.isArray(rows) && rows.length === 1 && rows[0] !== null && typeof rows[0] === 'object' && rows[0].status === 'held';
}

// Technician "Start work" gate (review of #194). The technician's current assignment is checked FIRST,
// and the payment is only read for the assigned (selected) technician, so an unassigned or invited-only
// technician can never learn whether a customer has paid. Returns null to allow, or an error code.
//   readAccess:  async () => the job's access for this technician ('selected' | 'invited'); throws if none
//   readPayment: async () => 'held' | 'not_paid' | 'unavailable'
export async function technicianStartGate({ readAccess, readPayment }) {
  if ((await readAccess()) !== 'selected') return 'NOT_FOUND';
  const paid = await readPayment();
  if (paid === 'held') return null;
  return paid === 'not_paid' ? 'PAYMENT_REQUIRED' : 'UNAVAILABLE';
}
