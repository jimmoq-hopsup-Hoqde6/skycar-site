"use client";
// Operations panel for problems with completed work (#183). First report: arrange a fix visit with the
// same technician. Second report: support ticket, handled in person. Money stays held until resolved.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, money, date } from './types';

type Followup = {
  id: string; journey_id: string; round: number; kind: 'fix_visit' | 'support_ticket'; status: 'open' | 'resolved';
  issue_details: string; resolution_note: string | null; created_at: string; resolved_at: string | null;
  payment: { status: string; amount_cents: number } | null;
};

export function OperationsFollowups() {
  const [items, setItems] = useState<Followup[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { const result = await api('/api/v1/operations/care'); setItems(Array.isArray(result.data?.followups) ? result.data.followups : null); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : 'Follow-ups could not load.'); }
  }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);

  async function resolve(item: Followup, form: HTMLFormElement) {
    const note = String(new FormData(form).get('note') ?? '').trim();
    if (note.length < 3) return;
    setBusy(item.id);
    try {
      await api('/api/v1/operations/followups', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: item.id, note }) });
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); }
    finally { setBusy(null); }
  }

  if (!items) return null;
  const open = items?.filter(i => i.status === 'open') ?? [];
  return (
    <section className="journey-panel operations-followups" aria-label="Problems with completed work">
      <p className="eyebrow">PROBLEMS WITH COMPLETED WORK</p>
      <h2>{open.length ? `${open.length} to sort out` : 'Nothing open'}</h2>
      <p className="care-help">1st report: arrange a fix visit with the same technician. 2nd report: support ticket, handled in person. Payment stays held until the customer confirms the work.</p>
      {error && <p role="alert">{error}</p>}
      <ul className="operations-followup-list">
        {items?.map(item => (
          <li key={item.id} data-status={item.status}>
            <strong>{item.kind === 'fix_visit' ? 'Fix visit needed' : 'Support ticket'} · report {item.round}</strong>
            <span>{date(item.created_at)} · <Link href={`/operations/care?id=${item.journey_id}`}>Open job</Link>{item.payment ? ` · ${money(item.payment.amount_cents)} ${item.payment.status === 'paid' ? 'held' : item.payment.status}` : ''}</span>
            <blockquote>{item.issue_details}</blockquote>
            {item.status === 'open'
              ? <form onSubmit={event => { event.preventDefault(); void resolve(item, event.currentTarget); }}>
                  <label className="care-field">What was agreed<input name="note" required minLength={3} maxLength={2000} placeholder={item.kind === 'fix_visit' ? 'Fix visit booked for Tue 10am' : 'Refunded 50%, technician paid 50%'} /></label>
                  <button className="care-entry-button" type="submit" disabled={busy === item.id}>Mark resolved</button>
                </form>
              : <p className="care-help">Resolved: {item.resolution_note}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
