"use client";
import { useCallback, useEffect, useState } from 'react';
import { readReserve } from '@/domain/technician/reserve.mjs';
import { api, money } from '@/features/care/journey/types';
import { day } from './membership';
import './membership.css';

type ReserveData = ReturnType<typeof readReserve>;
const PATH = '/api/v1/technician/reserve';

export function ReserveEntries({ entries }: { entries: ReserveData['entries'] }) {
  const names = { kept: 'Kept from a payout', used: 'Used to redo a job', released: 'Paid back' };
  return <ul>{entries.map((item, index) => <li key={`${item.at}:${index}`}>{day(item.at)}: {names[item.kind]}, {money(item.amount_cents)}{item.note && ` (${item.note})`}</li>)}</ul>;
}

/** The technician's warranty reserve (D-024). Shows nothing while it is off, unless Skycar already keeps some of their money. */
export function Reserve() {
  const [view, setView] = useState<{ on: boolean; reserve: ReserveData; account: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const call = useCallback(async (init?: RequestInit) => {
    try {
      const { data, account } = await api(PATH, init);
      setView({ on: data.on === true, reserve: readReserve(data.reserve), account });
      setError('');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Your warranty reserve could not be loaded.'); }
  }, []);
  useEffect(() => { queueMicrotask(() => void call()); }, [call]);

  async function agree(account: string | null) {
    setBusy(true);
    await call({ method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': account ?? '' }, body: JSON.stringify({ agree: true }) });
    setBusy(false);
  }

  if (!view && !error) return null;
  const reserve = view?.reserve;
  if (reserve && !view.on && !reserve.entries.length) return null;
  return <section className="technician-panel" aria-labelledby="reserve-title">
    <h2 id="reserve-title">Warranty reserve</h2>
    {error && <p className="technician-error" role="alert">{error}</p>}
    {reserve && <>
      {reserve.agreed_at && <p><strong>{money(reserve.balance_cents)}</strong> kept so far, up to {money(reserve.cap_cents)}.</p>}
      <p>Skycar keeps {reserve.percent}% of each payout until your reserve reaches {money(reserve.cap_cents)}, then stops. For a $600 payout, that is {money(600 * reserve.percent)}.</p>
      <ul>
        <li>If your work needs fixing, you get the first chance to put it right at no charge.</li>
        <li>If you can’t or won’t, Skycar pays another technician from your reserve. Later payouts then top it up again.</li>
        <li>It’s still your money. When you stop working with Skycar, you get back what’s left once the guarantee and warranty on your last job have ended. That can take up to 2 years.</li>
      </ul>
      {view.on && !reserve.agreed_at && <form onSubmit={event => { event.preventDefault(); void agree(view.account); }}>
        <fieldset disabled={busy}>
          <label className="technician-check"><input type="checkbox" required /> I agree to Skycar keeping this reserve from my payouts.</label>
          <button type="submit">{busy ? 'Saving…' : 'Agree to the warranty reserve'}</button>
        </fieldset>
      </form>}
      {reserve.agreed_at && <p className="technician-note">You agreed to this on {day(reserve.agreed_at)}.</p>}
      {!!reserve.entries.length && <details><summary>What was kept and used</summary><ReserveEntries entries={reserve.entries} /></details>}
    </>}
  </section>;
}
