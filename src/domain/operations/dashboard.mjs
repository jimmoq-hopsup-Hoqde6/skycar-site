// The staff dashboard (docs/DASHBOARD.md). The database works out every figure; this checks what is shown.

/** @typedef {'week' | 'month' | 'last_month' | 'all'} Period */
export const PERIODS = Object.freeze(/** @type {const} */ (['week', 'month', 'last_month', 'all']));

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const whole = value => Number.isSafeInteger(value);
const count = value => whole(value) && value >= 0;
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const stars = value => value === null || (typeof value === 'number' && value >= 1 && value <= 5);

function check(ok) { if (!ok) throw new Error('Unsupported dashboard'); }

/**
 * @template {string} K
 * @param {any} value @param {K[]} keys @param {(value: any) => boolean} [valid]
 * @returns {Record<K, number>}
 */
function numbers(value, keys, valid = count) {
  check(object(value) && keys.every(key => valid(value[key])));
  return /** @type {Record<K, number>} */ (Object.fromEntries(keys.map(key => [key, value[key]])));
}

/** @param {any} value */
export function readDashboard(value) {
  check(object(value) && PERIODS.includes(value.period) && time(value.generated_at)
    && [value.months, value.technicians, value.complaints?.open].every(Array.isArray)
    && stars(value.complaints.rating));
  return {
    period: /** @type {Period} */ (value.period),
    generated_at: /** @type {string} */ (value.generated_at),
    // True unless the site takes real card payments.
    practice: value.practice !== false,
    money: {
      ...numbers(value.money, ['customers_paid_cents', 'payments', 'refunded_cents', 'refunds', 'technicians_paid_cents', 'jobs_paid_out', 'held_now_cents',
        'vouchers_sold_cents', 'extras_paid_cents', 'vouchers_unused_cents']),
      // Below zero when a refund came after the technician was paid.
      ...numbers(value.money, ['kept_cents', 'gst_cents'], whole),
      // Technicians' warranty reserves (D-025).
      ...numbers({ reserves_cents: 0, ...value.money }, ['reserves_cents']),
      // Paid over time with Zip (D-049). Already part of customers_paid_cents.
      ...numbers({ pay_later_cents: 0, pay_later_payments: 0, pay_later_fees_cents: 0, pay_later_fees_missing: 0, ...value.money },
        ['pay_later_cents', 'pay_later_payments', 'pay_later_fees_cents', 'pay_later_fees_missing']),
    },
    months: /** @type {any[]} */ (value.months).map(item => {
      check(object(item) && /^\d{4}-\d{2}$/.test(item.month) && count(item.cents));
      return { month: /** @type {string} */ (item.month), cents: /** @type {number} */ (item.cents) };
    }),
    bookings: numbers(value.bookings, ['requests', 'confirmed', 'finished', 'cancelled']),
    now: numbers(value.now, ['waiting_for_quotes', 'customer_choosing', 'to_confirm', 'booked', 'under_way', 'cancellations']),
    waiting: numbers(value.waiting, ['payouts', 'refunds', 'voucher_refunds', 'extras_to_refund', 'applications', 'memberships']),
    technicians: /** @type {any[]} */ (value.technicians).map(item => {
      check(object(item) && typeof item.name === 'string' && stars(item.rating));
      return { name: /** @type {string} */ (item.name), rating: /** @type {number | null} */ (item.rating), ...numbers(item, ['jobs', 'value_cents', 'ratings', 'problems']) };
    }),
    complaints: {
      ...numbers(value.complaints, ['reported', 'low_ratings', 'ratings', 'with_support', 'being_fixed']),
      rating: /** @type {number | null} */ (value.complaints.rating),
      open: /** @type {any[]} */ (value.complaints.open).map(item => {
        check(object(item) && typeof item.request_id === 'string' && typeof item.details === 'string' && typeof item.with_support === 'boolean'
          && time(item.reported_at) && (item.technician === null || typeof item.technician === 'string'));
        return {
          request_id: /** @type {string} */ (item.request_id), technician: /** @type {string | null} */ (item.technician),
          details: /** @type {string} */ (item.details), with_support: /** @type {boolean} */ (item.with_support), reported_at: /** @type {string} */ (item.reported_at),
        };
      }),
    },
  };
}
