// Sends the 24-hour extra back to the card when the work didn't start in time (D-047). Kept apart from Stripe and the
// database so it can be tested.
/** @typedef {{ journey_id: string, payment_intent: string }} RushRefund */

/**
 * @template {RushRefund} T
 * @param {{ due: () => Promise<T[]>, list: (paymentIntent: string) => Promise<{ id: string, status: string, metadata?: Record<string, string> }[]>,
 *   create: (row: T) => Promise<{ id: string, status: string }>, record: (paymentIntent: string) => Promise<unknown>,
 *   save: (id: string, refund: string | null, outcome: 'pending' | 'done' | 'staff') => Promise<void>, refused: (error: any) => boolean, alert: (id: string) => void }} deps
 */
export async function runRushRefunds({ due, list, create, record, save, refused, alert }) {
  const summary = { done: 0, waiting: 0, staff: 0 };
  for (const row of await due()) {
    const id = row.journey_id;
    const giveToStaff = async refund => { await save(id, refund, 'staff'); alert(id); summary.staff++; };
    try {
      // An earlier try may have reached Stripe without us hearing back.
      let refund = (await list(row.payment_intent)).find(item => item.metadata?.skycar_rush === id);
      if (!refund) {
        try { refund = await create(row); }
        catch (error) { if (!refused(error)) throw error; await giveToStaff(null); continue; }
      }
      if (['failed', 'canceled'].includes(refund.status)) { await giveToStaff(refund.id); continue; }
      // The booking's payment first, so the invoice never sees one without the other.
      await record(row.payment_intent);
      const sent = refund.status === 'succeeded';
      await save(id, refund.id, sent ? 'done' : 'pending');
      summary[sent ? 'done' : 'waiting']++;
    } catch { summary.waiting++; console.error(JSON.stringify({ event: 'rush_refund_failed', id })); }
  }
  return summary;
}
