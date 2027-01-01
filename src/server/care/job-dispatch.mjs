// Sends jobs to available technicians. The database picks them (care_dispatch_job); this only asks it to run.
const log = (event, fields = {}) => console.error(JSON.stringify({ event, ...fields }));

/**
 * Runs one request (when given), then any that are waiting for another try. Never throws: the customer's
 * request is already saved, and a failed run is picked up again later.
 * `needs` is what the selected damage calls for (see jobNeeds), when the customer selected any.
 * `listPrices` also adds the quotes from technicians' cleaning price lists (docs/CLEANING_PRICES.md).
 * `rush` also looks after 24-hour jobs: it ends those that are over and sends the others on to everyone (docs/RUSH_SERVICE.md).
 * @param {{ db: any, id?: string | null, needs?: string[] | null, limit?: number, listPrices?: boolean, rush?: boolean }} options
 */
export async function dispatchJobs({ db, id = null, needs = null, limit = 5, listPrices = false, rush = false }) {
  const summary = { ran: 0, invited: 0, failed: 0 };
  const run = async (requestId, args = {}) => {
    try {
      const { data, error } = await db.rpc('care_dispatch_job', { p_id: requestId, ...args });
      if (error || !data) throw new Error('DISPATCH_FAILED');
      if (listPrices && (await db.rpc('care_cleaning_refresh', { p_journey: requestId })).error) throw new Error('PRICES_FAILED');
      summary.ran++; summary.invited += data.added;
    } catch { summary.failed++; log('job_dispatch_failed', { id: requestId }); }
  };
  if (id) await run(id, needs ? { p_needs: needs } : {});
  if (rush) try {
    if ((await db.rpc('care_rush_run', { p_limit: 50 })).error) throw new Error('RUSH_FAILED');
  } catch { summary.failed++; log('rush_run_failed'); }
  try {
    const { data, error } = await db.rpc('care_due_job_dispatches', { p_limit: limit });
    if (error || !Array.isArray(data)) throw new Error('DUE_FAILED');
    for (const due of data) if (due !== id) await run(due);
  } catch { summary.failed++; log('job_dispatch_sweep_failed'); }
  return summary;
}
