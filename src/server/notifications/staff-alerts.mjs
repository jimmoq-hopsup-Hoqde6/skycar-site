// Emails telling Skycar staff that something in the operations queue needs them. No customer details:
// the message says what happened and links to the sign-in protected queue.
import { createHash } from 'node:crypto';

const copy = {
  new_request: ['New request', 'A customer has sent a new request.'],
  booking_requested: ['Booking to confirm', 'A customer has chosen a quote and time. Confirm the booking so they can pay.'],
  cancellation_requested: ['Cancellation to confirm', 'A customer has asked to cancel. The appointment stays held until you confirm.'],
  quote_late: ['No quote yet', 'A customer has waited longer than we aim for, or no technician is free. Open the job to see who was asked, and call or invite someone.'],
  booking_late: ['Booking still to confirm', 'A customer chose a technician and has waited over an hour for an answer about the time. Call the technician, or confirm the booking if it already has a time.'],
  completion_issue: ['Problem reported', 'A customer has reported a problem with finished work. The technician is not paid while it is open.'],
  extra_payment_to_refund: ['Payment to refund', 'A customer paid for extra work that had already ended, or paid twice. Open the job to refund it, or refund it in Stripe if it isn’t listed there.'],
  rush_refund_to_send: ['24-hour extra to refund', 'A 24-hour job didn’t start in time, and the extra couldn’t go back to the card by itself. Refund it in Stripe, or return it to the customer’s voucher.'],
  agreed_refund_waiting: ['Refund not sent yet', 'A customer and technician agreed to cancel, but the full refund hasn’t gone through. Skycar keeps trying for a week. Check the job, and Stripe’s balance.'],
};
export const STAFF_ALERT_KINDS = Object.freeze(Object.keys(copy));

/** The alert each customer action raises. Other actions don't need staff. */
export const STAFF_ALERT_FOR_ACTION = Object.freeze({
  select_quote: 'booking_requested', request_cancel: 'cancellation_requested', report_completion_issue: 'completion_issue',
});

export function renderStaffAlert(kind, requestId, baseUrl) {
  if (!Object.hasOwn(copy, kind)) throw new Error('UNKNOWN_KIND');
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new Error('INVALID_REQUEST');
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' && base.hostname !== 'localhost') throw new Error('INVALID_BASE_URL');
  const [title, line] = copy[kind], link = new URL('/operations/care', base).toString();
  return {
    subject: `Skycar: ${title.toLowerCase()} (${requestId.slice(0, 8)})`,
    text: `${title}\n\n${line}\nRequest: ${requestId}\n\nOpen the queue: ${link}`,
    html: `<!doctype html><html><body style="font-family:sans-serif;color:#111827"><h1 style="font-size:20px">${title}</h1><p>${line}</p><p>Request: ${requestId}</p><p><a href="${link}">Open the queue</a></p></body></html>`,
  };
}

/** Sends one alert, trying three times. `key` identifies the customer's action, so a repeat sends nothing new. */
export async function sendStaffAlert({ kind, requestId, key, to, baseUrl, send, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const message = { to, ...renderStaffAlert(kind, requestId, baseUrl), idempotencyKey: `skycar-staff-${kind}-${createHash('sha256').update(key).digest('hex').slice(0, 32)}` };
  let result;
  for (const delay of [0, 1000, 4000]) {
    if (delay) await wait(delay);
    result = await send(message);
    if (result.outcome !== 'retry') break;
  }
  return result;
}
