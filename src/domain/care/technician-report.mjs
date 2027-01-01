// A customer reports their technician to Skycar (D-065). Only Skycar staff ever see a report; technician pages must not use this file.

export const REPORT_REASONS = Object.freeze({
  behaviour: 'Rude, threatening or harassing',
  sexual: 'Sexual comments or behaviour',
  discrimination: 'Treated me badly because of who I am',
  safety: 'Unsafe, or affected by alcohol or drugs',
  contact: 'Contacted me about something other than the job',
  payment: 'Asked me to pay outside Skycar',
  other: 'Something else',
});
export const DETAILS_MAX = 2000;
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const text = value => typeof value === 'string';
const time = value => text(value) && Number.isFinite(Date.parse(value));
function check(ok) { if (!ok) throw new Error('Unsupported technician report'); }

/** What the customer sends. The words are optional, unless the reason is "Something else". @param {any} value */
export function readReportCommand(value) {
  check(value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join() === 'details,expert_id,reason' && uuid(value.expert_id)
    && text(value.reason) && Object.hasOwn(REPORT_REASONS, value.reason) && text(value.details));
  const details = value.details.trim();
  check(details.length <= DETAILS_MAX && (value.reason !== 'other' || details.length >= 3));
  return { expert_id: /** @type {string} */ (value.expert_id), reason: /** @type {keyof typeof REPORT_REASONS} */ (value.reason), details };
}

/** What staff see: open reports first, oldest first, then the latest closed ones. @param {any} value */
export function readReports(value) {
  check(value && Number.isSafeInteger(value.open) && value.open >= 0 && Array.isArray(value.items));
  return { open: /** @type {number} */ (value.open), items: /** @type {any[]} */ (value.items).map(item => {
    check(item && uuid(item.id) && uuid(item.request_id) && uuid(item.expert_id) && text(item.technician) && Object.hasOwn(REPORT_REASONS, item.reason) && text(item.details)
      && time(item.reported_at) && Number.isSafeInteger(item.others) && item.others >= 0
      && (item.closed_at === null ? item.note === null : time(item.closed_at) && text(item.note)));
    return {
      id: /** @type {string} */ (item.id), request_id: /** @type {string} */ (item.request_id),
      expert_id: /** @type {string} */ (item.expert_id), technician: /** @type {string} */ (item.technician),
      reason: /** @type {keyof typeof REPORT_REASONS} */ (item.reason), details: /** @type {string} */ (item.details), reported_at: /** @type {string} */ (item.reported_at),
      // Other reports about the same technician, closed ones included.
      others: /** @type {number} */ (item.others),
      closed_at: /** @type {string | null} */ (item.closed_at), note: /** @type {string | null} */ (item.note),
    };
  }) };
}
