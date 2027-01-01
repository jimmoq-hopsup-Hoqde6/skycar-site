// Email wording for journey updates (#52): customers, plus technicians asked to quote (job_invited).
// Plain, short, no prices or addresses: the
// journey page shows the details after the customer signs in or opens it on their device.

import { emailBrand } from './brand.mjs';

const SERVICE = { repair: 'scratch and dent repair', cleaning: 'car cleaning' };
const TIME_ZONE = 'Australia/Adelaide';

export function formatAppointment(startsAt, endsAt) {
  if (!startsAt) return null;
  const start = new Date(startsAt), end = endsAt ? new Date(endsAt) : null;
  if (Number.isNaN(start.getTime()) || (end && Number.isNaN(end.getTime()))) return null;
  const day = new Intl.DateTimeFormat('en-AU', { timeZone: TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long' }).format(start);
  const time = date => new Intl.DateTimeFormat('en-AU', { timeZone: TIME_ZONE, hour: 'numeric', minute: '2-digit', hour12: true }).format(date).replace(' ', '').toLowerCase();
  return end ? `${day}, ${time(start)}–${time(end)}` : `${day}, ${time(start)}`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** The shared Skycar email layout. `body` is a list of plain-text lines. `site` is only needed when the button leaves Skycar. */
export function emailHtml({ heading, body, link, action = undefined, footer = undefined, site = link }) {
  return `<!doctype html><html><body style="margin:0;background:#f4f5f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111827">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
${emailBrand(site)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:0 0 12px 12px;padding:12px 28px 28px">
<tr><td style="padding-top:16px;font-size:22px;font-weight:700">${escapeHtml(heading)}</td></tr>
${body.map(line => `<tr><td style="padding-top:12px;font-size:16px;line-height:1.5">${escapeHtml(line)}</td></tr>`).join('\n')}
${action ? `<tr><td style="padding-top:24px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#0b0c0e;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">${escapeHtml(action)}</a></td></tr>` : ''}
<tr><td style="padding-top:28px;font-size:13px;color:#6b7280">Skycar car care · ${footer ?? 'You’re receiving this because you booked a service with Skycar.'}</td></tr>
</table></td></tr></table></body></html>`;
}

const copy = {
  request_sent: () => ({
    subject: 'We’ve got your Skycar request',
    heading: 'Your request is on its way',
    lines: ['You can close Skycar now. We’ll email you when a technician sends a quote.', 'Technicians answer from 8 am to 6 pm. Open your request to see who we’ve asked and when to expect your first quote. You pay nothing until your booking is confirmed.'],
    action: 'View your request',
  }),
  quote_late: () => ({
    subject: 'We’re still working on your Skycar quote',
    heading: 'Your quote is taking longer than it should',
    lines: ['We don’t have a quote for you yet, and we’re sorry about the wait. Skycar staff have been told to follow it up.', 'You don’t need to do anything. We’ll email you when a quote arrives.'],
    action: 'View your request',
  }),
  booking_late: () => ({
    subject: 'We’re still confirming your Skycar booking',
    heading: 'Your booking is taking longer than it should',
    lines: ['Your booking isn’t confirmed yet, and we’re sorry about the wait. Skycar staff have been told.', 'You don’t need to do anything. We’ll email you when it’s confirmed, and you pay after that.'],
    action: 'View your booking',
  }),
  quote_ready: () => ({
    subject: 'Your Skycar quote is ready',
    heading: 'Your quote is ready',
    lines: ['A technician has reviewed your request and sent a quote.', 'Open your booking to see the technician and the price. When you choose one, you agree on a day and time together.'],
    action: 'View your quote',
  }),
  booking_confirmed: ({ appointment }) => ({
    subject: appointment ? `Booking confirmed: ${appointment}` : 'Your Skycar booking is confirmed',
    heading: 'Your booking is confirmed',
    lines: [appointment ? `We’ll see you on ${appointment}.` : 'Your appointment is confirmed.', 'You can check the details or ask to change it from your booking page.'],
    action: 'View your booking',
  }),
  job_completed: ({ autoFinish, service }) => ({
    subject: 'Your Skycar job is done',
    heading: 'Your job is done',
    // Photos are optional for cleaning (D-019), so this email doesn't promise them there.
    lines: [service === 'cleaning' ? 'Your technician has finished.' : 'Your technician has finished and added photos of the completed work.', 'Please look over the work, in daylight if you can. If you’re happy, press “Sign off”. If not, you can ask your technician to come back.',
      ...(autoFinish ? ['If you do nothing in time, the job finishes by itself and your technician is paid. Your booking shows until when you can answer.'] : []), 'Then you can rate your technician and keep them for next time.'],
    action: 'Check and sign off',
  }),
  finish_reminder: ({ autoFinish }) => ({
    subject: 'Please sign off your Skycar job',
    heading: 'Are you happy with the work?',
    lines: ['Your technician is done and is waiting for your answer.', 'If you’re happy, press “Sign off”. If something isn’t right, ask your technician to come back.',
      ...(autoFinish ? ['If you do neither by midnight tonight, the job finishes by itself and your technician is paid. We don’t do that while a problem is open.'] : [])],
    action: 'Answer now',
  }),
  finished_automatically: () => ({
    subject: 'Your Skycar job is finished',
    heading: 'Your job is finished',
    lines: ['We didn’t hear from you in time, so your job finished by itself and we’re paying your technician.', 'If something isn’t right, open your booking and tell us. Your satisfaction guarantee still covers you.'],
    action: 'View your booking',
  }),
  booking_cancelled: () => ({
    subject: 'Your Skycar booking was cancelled',
    heading: 'Your booking was cancelled',
    lines: ['Your booking has been cancelled. No further action is needed.', 'If this wasn’t expected, reply to this email and we’ll help.'],
    action: 'View your booking',
  }),
  job_invited: () => ({
    subject: 'New Skycar job to quote',
    heading: 'A new job is ready for your quote',
    lines: ['A customer in your area has sent a job, and you’re one of the technicians asked to quote.', 'Open it to see the photos and details, then approve the price, change it, or decline. The customer is waiting, so please answer within the hour if you can.'],
    action: 'View the job',
    path: '/technician/jobs/',
    footer: 'You’re receiving this because you’re a Skycar technician.',
  }),
  // Sent straight away by followUpWaits, not through the queue.
  quote_reminder: () => ({
    subject: 'A customer is still waiting for your quote',
    heading: 'Can you do this job?',
    lines: ['A customer sent this job and has no quote yet.', 'Please approve the price or change it, or decline so we can ask someone else.'],
    action: 'View the job',
    path: '/technician/jobs/',
    footer: 'You’re receiving this because you’re a Skycar technician.',
  }),
  technician_on_the_way: () => ({
    subject: 'Your Skycar technician is on the way',
    heading: 'Your technician is on the way',
    lines: ['They’ve set off for your booking today.', 'Open your booking to see when they expect to arrive.'],
    action: 'See arrival time',
  }),
  // Cleaning booked and paid straight from a price list (D-027).
  cleaning_booked: ({ appointment, service }) => ({
    subject: `New ${service === 'cleaning' ? 'cleaning ' : ''}job${appointment ? `: ${appointment}` : ' booked'}`,
    heading: 'You have a new booking',
    lines: [appointment ? `A customer booked and paid for one of your free times, on ${appointment}.` : 'A customer booked and paid for one of your free times.', 'Open it to see the address and the details. If you can’t do it, reply to this email straight away.'],
    action: 'View the job',
    path: '/technician/jobs/',
    footer: 'You’re receiving this because you’re a Skycar technician.',
  }),
  // Someone else is paying (docs/PAYER_LINKS.md).
  payer_paid: ({ appointment }) => ({
    subject: 'Your Skycar booking is paid',
    heading: 'Your booking is paid and secured',
    lines: ['The person you sent your payment link to has paid.', ...(appointment ? [`We’ll see you on ${appointment}.`] : []), 'Skycar holds the money until the job is finished. You check the work and sign it off.'],
    action: 'View your booking',
  }),
  payer_expired: () => ({
    subject: 'Your Skycar booking isn’t paid yet',
    heading: 'Your payment link has run out',
    lines: ['The person you sent your payment link to hasn’t paid, and the link no longer works. Nobody has been charged.', 'Your booking needs to be paid before the work can start. Open it to send a new link or pay it yourself.'],
    action: 'Sort out the payment',
  }),
  booking_released: () => ({
    subject: 'Your Skycar time is no longer held',
    heading: 'Your time is no longer held',
    lines: ['We held your time for you, but it wasn’t paid for in time, so others can book it again. You haven’t been charged.', 'Your request is still here. Open it to choose a new time.'],
    action: 'Choose a new time',
  }),
  fix_needed: () => ({
    subject: 'A customer reported a problem with your Skycar job',
    heading: 'Please offer a time to fix it',
    lines: ['A customer has told us something isn’t right with work you finished.', 'Open the job to read what they said and offer a time to come back at no extra cost. If you haven’t been paid for it yet, your payout waits until the job is finished.'],
    action: 'View the job',
    path: '/technician/jobs/',
    footer: 'You’re receiving this because you’re a Skycar technician.',
  }),
  fix_time_offered: ({ appointment }) => ({
    subject: 'Your technician can come back to fix it',
    heading: 'Does this time suit you?',
    lines: [appointment ? `Your technician can come back on ${appointment}.` : 'Your technician has offered a time to come back.', 'Open your booking to accept it or ask for another time.'],
    action: 'Answer now',
  }),
  fix_booked: ({ appointment }) => ({
    subject: appointment ? `Fix visit booked: ${appointment}` : 'Fix visit booked',
    heading: 'Your fix visit is booked',
    lines: [appointment ? `The customer accepted ${appointment}.` : 'The customer accepted your time.', 'When you’ve finished, open the job and say what you did.'],
    action: 'View the job',
    path: '/technician/jobs/',
    footer: 'You’re receiving this because you’re a Skycar technician.',
  }),
  fix_check: ({ autoFinish }) => ({
    subject: 'Please check the work again',
    heading: 'Please check the work again',
    lines: ['The problem you reported has been worked on.', 'Take a look today, then press “Sign off” or tell us if something still isn’t right.',
      ...(autoFinish ? ['If you do nothing in time, the job finishes by itself and your technician is paid. Your booking shows until when you can answer.'] : [])],
    action: 'Check the work',
  }),
  rain_expected: ({ appointment }) => ({
    subject: 'Rain is likely for your Skycar booking',
    heading: 'Rain is likely for your booking',
    lines: [appointment ? `Your booking is on ${appointment}, and the forecast now shows rain.` : 'The forecast now shows rain for your booking.', 'If the work can be done under cover, such as in a garage or carport, there may be nothing to change. If not, reply to this email and we’ll help you find another day.'],
    action: 'View your booking',
  }),
  rain_expected_technician: ({ appointment }) => ({
    subject: 'Rain is likely for your Skycar job',
    heading: 'Rain is likely for your job',
    lines: [appointment ? `Your job is on ${appointment}, and the forecast now shows rain.` : 'The forecast now shows rain for your job.', 'Please check with the customer that the work can be done under cover. If it can’t, reply to this email and we’ll help you both find another day.'],
    action: 'View the job',
    path: '/technician/jobs/',
    footer: 'You’re receiving this because you’re a Skycar technician.',
  }),
  // From here on: sent straight away (emailCustomerNow, emailTechnicianNow), not through the queue.
  extra_work: () => ({
    subject: 'Your technician found extra work',
    heading: 'Your OK is needed for extra work',
    lines: ['Your technician found something that isn’t in your quote.', 'Open your booking to see the work and its price. It only goes ahead if you approve and pay for it. If you say no, your original job stays at the same price.'],
    action: 'See the extra work',
  }),
  // A regular cleaning plan (cleaning-reminders.mjs), a week before the next visit.
  clean_due: ({ appointment }) => ({
    subject: 'Time to book your next Skycar clean',
    heading: 'Your next clean is coming up',
    lines: [appointment ? `Your usual time would be ${appointment}.` : 'Your next regular clean is about a week away.', 'It isn’t booked yet. Open your plan to book it, skip this one or stop the plan. You only pay for the cleans you book.'],
    action: 'Book or skip it',
    hash: '#plan',
    footer: 'You’re receiving this because you have a regular cleaning plan with Skycar. You can stop it any time from the same page.',
  }),
  // Chat messages (message-emails.mjs), also outside the queue. The message itself is never in the email.
  new_message: () => ({
    subject: 'New message from a Skycar technician',
    heading: 'You have a new message',
    lines: ['A technician sent you a message about your job.', 'Please answer in Skycar. Replies to this email don’t reach the technician.'],
    action: 'Read and reply',
    hash: '#messages',
  }),
  new_message_technician: () => ({
    subject: 'New message from a Skycar customer',
    heading: 'You have a new message',
    lines: ['A customer sent you a message about a job.', 'Please answer in Skycar. Replies to this email don’t reach the customer.'],
    action: 'Read and reply',
    path: '/technician/jobs/',
    hash: '#messages',
  }),
  // Agreeing on the day and time (D-034).
  chosen_technician: () => ({
    subject: 'A Skycar customer picked you',
    heading: 'The customer picked you',
    lines: ['A customer chose you for their job.', 'Open it to suggest a day and time. Once you both agree, the booking is confirmed.'],
    action: 'Suggest a time',
    path: '/technician/jobs/',
    hash: '#time',
    footer: 'You’re receiving this because you’re a Skycar technician.',
  }),
  time_offered: () => ({
    subject: 'Your Skycar technician suggested a time',
    heading: 'Does this time suit you?',
    lines: ['Your technician suggested a day and time for your job.', 'Open your booking to accept it or suggest another. You pay once you’ve agreed.'],
    action: 'See the time',
    hash: '#time',
  }),
  time_offered_technician: () => ({
    subject: 'A Skycar customer suggested a time',
    heading: 'Does this time suit you?',
    lines: ['Your customer suggested a day and time for their job.', 'Open the job to accept it or suggest another. The customer is waiting for your answer.'],
    action: 'See the time',
    path: '/technician/jobs/',
    hash: '#time',
    footer: 'You’re receiving this because you’re a Skycar technician.',
  }),
  time_agreed_technician: () => ({
    subject: 'Your Skycar job is booked',
    heading: 'The customer accepted your time',
    lines: ['Your booking is confirmed. The customer pays next, before the work starts.', 'Open the job to see the day, the address and what to do next.'],
    action: 'View the job',
    path: '/technician/jobs/',
    footer: 'You’re receiving this because you’re a Skycar technician.',
  }),
  // Itemised invoice for an insurer (docs/INVOICES.md).
  split_wanted_technician: () => ({
    subject: 'A Skycar customer needs your price split up',
    heading: 'Can you split up your price?',
    lines: ['Your customer is claiming a finished repair back, and insurers often want labour, paint and parts shown separately.', 'Open the job and enter how your price was made up. It takes about a minute, and what you’re paid doesn’t change.'],
    action: 'Split the price',
    path: '/technician/jobs/',
    hash: '#price-split',
    footer: 'You’re receiving this because you’re a Skycar technician.',
  }),
  split_ready: () => ({
    subject: 'Your itemised Skycar invoice is ready',
    heading: 'Your itemised invoice is ready',
    lines: ['Your technician has split the price into labour, paint and parts.', 'Open your booking to download the itemised invoice for your insurer.'],
    action: 'Get your invoice',
    hash: '#insurer-invoice',
  }),
  cancel_offered: () => ({
    subject: 'Your technician asks to cancel your Skycar job',
    heading: 'Do you agree to cancel?',
    lines: ['Your technician has asked to cancel your job.', 'Open your booking to answer. If you agree, the job stops and we refund everything you paid straight away. If you say no, the job goes ahead as booked.'],
    action: 'Answer now',
  }),
  cancel_offered_technician: () => ({
    subject: 'The customer asks to cancel your Skycar job',
    heading: 'Do you agree to cancel?',
    lines: ['The customer has asked to cancel this job.', 'Open the job to answer. If you agree, the customer is refunded in full and you aren’t paid for it. If you say no, the job goes ahead as booked.'],
    action: 'Answer now',
    path: '/technician/jobs/',
    footer: 'You’re receiving this because you’re a Skycar technician.',
  }),
  cancelled_together_technician: () => ({
    subject: 'Your Skycar job was cancelled',
    heading: 'The customer agreed to cancel',
    lines: ['This job is cancelled, as you suggested. Please don’t do any more work on it.', 'The customer gets a full refund, so you aren’t paid for this job.'],
    action: 'See your jobs',
    path: '/technician/jobs/',
    footer: 'You’re receiving this because you’re a Skycar technician.',
  }),
};

export const NOTIFICATION_KINDS = Object.freeze(Object.keys(copy));

export function renderJourneyEmail({ kind, journeyId, service, startsAt, endsAt }, { baseUrl, autoFinish = false }) {
  if (!Object.hasOwn(copy, kind)) throw new Error('UNKNOWN_KIND');
  if (!/^[0-9a-f-]{36}$/i.test(journeyId)) throw new Error('INVALID_JOURNEY');
  const base = new URL(baseUrl);
  if (base.protocol !== 'https:' && base.hostname !== 'localhost') throw new Error('INVALID_BASE_URL');
  const message = copy[kind]({ appointment: formatAppointment(startsAt, endsAt), autoFinish, service });
  const link = new URL(`${message.path ?? '/care/journey/'}${journeyId.toLowerCase()}${message.hash ?? ''}`, base).toString();
  const serviceLine = SERVICE[service] ? `Service: ${SERVICE[service]}` : null;
  const body = [...message.lines, ...(serviceLine ? [serviceLine] : [])];
  const text = [`${message.heading}`, '', ...body, '', `${message.action}: ${link}`, '', '— Skycar car care'].join('\n');
  const html = emailHtml({ heading: message.heading, body, link, action: message.action, footer: message.footer });
  return { subject: message.subject, text, html };
}
