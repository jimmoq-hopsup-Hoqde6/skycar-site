"use client";
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { dollarsToCents, readReserves } from '@/domain/technician/reserve.mjs';
import { money } from '@/features/care/journey/types';
import { applicationApi } from './application-api';
import { day } from './membership';
import { ReserveEntries } from './reserve';
import './inbox.css';
import './membership.css';

type Item = ReturnType<typeof readReserves>[number];
const PATH = '/api/v1/operations/reserves';

/** One form for one payment. Its id stays the same on a retry, so a lost answer never records the payment twice. */
function MoveForm({ item, kind, busy, onSave }: { item: Item; kind: 'used' | 'released'; busy: boolean; onSave: (body: object, done: string) => Promise<void> }) {
  const [id] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  const used = kind === 'used';
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget), amount = dollarsToCents(String(form.get('amount')));
    if (amount === null || amount > item.balance_cents) { setError(`Enter an amount up to ${money(item.balance_cents)}.`); return; }
    setError('');
    void onSave({ id, expert_id: item.expert_id, kind, amount_cents: amount, journey_id: used ? form.get('job') : null, note: String(form.get('note')).trim() },
      used ? `${money(amount)} used from ${item.business_name}’s reserve.` : `${money(amount)} recorded as paid back to ${item.business_name}.`);
  }
  return <details><summary>{used ? 'Record a job someone else redid' : 'Record money paid back'}</summary>
    <form onSubmit={submit}><fieldset disabled={busy}>
      <p>{used ? 'Only when this technician couldn’t or wouldn’t fix it themselves. Pay the other technician first. This only records it.' : 'Pay the technician first. This only records it.'}</p>
      {used && <label>Reported job<select name="job" required defaultValue=""><option value="">Choose the job</option>{item.jobs.map(job => <option key={job.id} value={job.id}>{day(job.reported_at)}: {job.details}</option>)}</select></label>}
      <label>Amount in dollars<input name="amount" inputMode="decimal" required /></label>
      <label>{used ? 'Who redid it, shown to this technician' : 'How it was paid, shown to this technician'}<input name="note" required minLength={5} maxLength={300} /></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit">Save</button>
    </fieldset></form></details>;
}

function releaseNote(item: Item) {
  if (item.open_jobs) return `Can’t go back yet. Jobs not finished or with an open problem: ${item.open_jobs}.`;
  return item.release_from && Date.parse(item.release_from) > Date.now() ? `If they leave now, it can go back from ${day(item.release_from)}, when the promises on their last job end.` : null;
}

/** Staff see each technician's warranty reserve and record what was paid out of it (D-025). */
export function ReserveReview() {
  const [view, setView] = useState<{ on: boolean; list: Item[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    try {
      const data = await applicationApi(PATH) as { on?: unknown; reserves?: unknown } | null;
      setView({ on: data?.on === true, list: readReserves(data?.reserves) });
      return true;
    } catch (caught) { setView(null); setError(caught instanceof Error ? caught.message : 'Warranty reserves could not be loaded.'); return false; }
  }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);

  async function save(body: object, done: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await applicationApi(PATH, body); setNotice(done); await load(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Please try again.'); }
    setBusy(false);
  }

  if (!view && !error) return null;
  const agreed = view?.list.filter(item => item.agreed_at) ?? [], others = view?.list.filter(item => !item.agreed_at) ?? [];
  if (view && !view.on && !agreed.length) return null;
  return <section className="technician-panel" id="reserves" aria-labelledby="reserve-review-title">
    <h2 id="reserve-review-title">Warranty reserves</h2>
    <p>10% of each payout is kept, up to $1,000 for each technician, to pay for redoing faulty work. It’s still the technician’s money, so keep it apart from Skycar’s.</p>
    {view && !view.on && <p>Switched off: nothing new is being kept.</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <ul className="membership-list">{agreed.map(item => <li key={`${item.expert_id}:${item.entries.length}`}>
      <div><strong>{item.business_name}: {money(item.balance_cents)}</strong>{item.balance_cents > 0 && releaseNote(item) && <p>{releaseNote(item)}</p>}
        {!!item.entries.length && <details><summary>History</summary><ReserveEntries entries={item.entries} /></details>}
        {item.balance_cents > 0 && <>
          {!!item.jobs.length && <MoveForm item={item} kind="used" busy={busy} onSave={save} />}
          {!releaseNote(item) && <MoveForm item={item} kind="released" busy={busy} onSave={save} />}
        </>}
      </div></li>)}</ul>
    {view?.on && !!others.length && <p>Haven’t agreed yet, so they’re paid in full: {others.map(item => item.business_name).join(', ')}. They can agree on their Payouts page.</p>}
  </section>;
}
