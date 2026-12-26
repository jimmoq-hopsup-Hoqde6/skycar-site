// Saves and reads the AI estimate that goes with a job (#203). Callers check access first.
import { readEstimateRequest } from '../../domain/quoting/estimate.ts';
import { estimateDecision, readJobEstimate } from '../../domain/quoting/job-estimate.mjs';

const log = event => console.error(JSON.stringify({ event }));

/**
 * Prices the selected damage again on the server and keeps it with the request, so a price can never be sent in by a browser.
 * A request without a usable estimate is still a good request: failures are logged, never shown to the customer.
 */
export async function saveJobEstimate({ db, requestId, areas, requestEstimate }) {
  try {
    const request = readEstimateRequest({ areas });
    let estimate = null;
    // The selected damage is still worth keeping when the quoting service can't answer (#204).
    try { estimate = await requestEstimate(request); } catch { log('job_estimate_unavailable'); }
    // The first saved estimate stands when the same request is sent again.
    const { error } = await db.from('care_request_estimates').upsert(
      { request_id: requestId, areas: request.areas.map(({ panel, parts, damage, photos }) => ({ panel, parts, damage, photos })), estimate }, { onConflict: 'request_id', ignoreDuplicates: true });
    if (error) log('job_estimate_not_saved');
  } catch { log('job_estimate_not_saved'); }
}

/** Null when there is no estimate or it can't be read: the technician can always quote without one. */
export async function readSavedEstimate(db, requestId) {
  try {
    const { data, error } = await db.from('care_request_estimates').select('estimate').eq('request_id', requestId).maybeSingle();
    if (error) { log('job_estimate_not_read'); return null; }
    return data?.estimate ? readJobEstimate(data.estimate) : null;
  } catch { log('job_estimate_not_read'); return null; }
}

/**
 * @param {{db:any,quoteId:any,estimate:any,priceCents:number,reason?:string,reasonCode?:unknown}} input
 * Keeps the technician's answer to the estimate. Returns false when it could not be saved, so the same action can be retried.
 */
export async function saveEstimateDecision({ db, quoteId, estimate, priceCents, reason, reasonCode = null }) {
  const decision = estimateDecision(estimate, priceCents);
  if (!decision) return true;
  const { error } = await db.from('care_quote_estimate_decisions').upsert(
    { quote_id: quoteId, decision, reason: decision === 'changed' ? reason : null, reason_code: decision === 'changed' ? reasonCode : null }, { onConflict: 'quote_id', ignoreDuplicates: true });
  return !error;
}

/** Keeps what the technician says the job was worth on site (#204). It never changes the quote, the payment or the payout. */
export async function saveOnsitePrice({ db, journeyId, onsite }) {
  const { error } = await db.from('care_onsite_prices').upsert(
    { journey_id: journeyId, price_cents: onsite.price_cents, reason_code: onsite.reason_code, reason: onsite.reason.trim() },
    { onConflict: 'journey_id', ignoreDuplicates: true });
  return !error;
}
