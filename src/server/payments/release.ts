// Release held payments after the customer confirms the work (#54).
import 'server-only';
import { after } from 'next/server';
import { paymentsEnabled, paymentDependencies } from './config';
import { releasePayment } from './payment-service.mjs';

export async function releaseHeldPayments(limit = 25) {
  if (!paymentsEnabled()) return { disabled: true };
  const deps = paymentDependencies();
  const journeys = await deps.store.releasableJourneys(limit);
  const outcomes: Record<string, number> = {};
  for (const journeyId of journeys) {
    let outcome = 'failed';
    try { outcome = await releasePayment({ ...deps, journeyId }); } catch { console.warn(JSON.stringify({ event: 'payment_release_failed' })); }
    outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
  }
  return { checked: journeys.length, outcomes };
}

// Runs after the response; a failure never affects the customer's confirmation, and the sweep retries.
export function kickPaymentRelease(journeyId: string) {
  if (!paymentsEnabled()) return;
  after(async () => {
    try { await releasePayment({ ...paymentDependencies(), journeyId }); }
    catch { console.warn(JSON.stringify({ event: 'payment_release_failed' })); }
  });
}
