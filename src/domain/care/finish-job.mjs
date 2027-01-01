// Finishing the job on the day (D-020): the customer signs off the work or asks for the technician to come back.

/** Whether an unanswered job finishes by itself at the end of the next day (D-063). `AUTO_FINISH_JOBS=practice` works with Stripe's
 * test keys only. `on` covers real payments too, and needs emails on, so the customer has been told and reminded.
 * @param {Record<string, string | undefined>} env */
export function autoFinishOn(env) {
  if (env.AUTO_FINISH_JOBS === 'practice') return Boolean(env.STRIPE_SECRET_KEY?.startsWith('sk_test_'));
  return env.AUTO_FINISH_JOBS === 'on' && env.NOTIFICATIONS_EMAIL === 'on' && Boolean(env.RESEND_API_KEY) && Boolean(env.SKYCAR_PUBLIC_URL);
}

/** The last day the customer can answer, in Adelaide: the deadline is the midnight that ends it.
 * @param {string} finishBy */
export const lastDay = finishBy => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', weekday: 'long', day: 'numeric', month: 'long' }).format(Date.parse(finishBy) - 1);

const ANSWERS = ['waiting', 'finished', 'problem'];

/** What the technician sees after finishing. `finish_by`: when the job finishes by itself, if it does.
 * @returns {{ answer: 'waiting' | 'finished' | 'problem', finish_by: string | null }} */
export function readCustomerAnswer(value) {
  if (value === null || typeof value !== 'object' || !ANSWERS.includes(value.answer) || !(value.finish_by === null || Number.isFinite(Date.parse(value.finish_by)))) throw new Error('Unsupported customer answer');
  return value;
}

/** @returns {{ answer: 'waiting' | 'finished' | 'problem', finish_by: string | null } | null} */
export function customerAnswer(reviewState, finishBy) {
  const answer = { awaiting_review: 'waiting', confirmed: 'finished', issue_reported: 'problem' }[reviewState];
  return answer ? { answer, finish_by: answer === 'waiting' ? finishBy : null } : null;
}
