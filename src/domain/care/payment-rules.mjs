// Care payment rules shared by the server paths that act on a confirmed booking (#54, D-012).

// Work may only start once the customer's payment is held by Skycar. `rows` is the result of the
// care_payment_summary database function (zero or one row).
export function paymentAllowsWorkStart(rows) {
  return Array.isArray(rows) && rows.length === 1 && rows[0] !== null && typeof rows[0] === 'object' && rows[0].status === 'held';
}
