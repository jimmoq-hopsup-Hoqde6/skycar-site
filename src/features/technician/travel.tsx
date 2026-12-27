"use client";
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/features/care/journey/types';
import { DEFAULT_TRAVEL_KM, TRAVEL_KM, readTravel } from '@/domain/technician/travel.mjs';

type Saved = ReturnType<typeof readTravel>;

/** Technicians choose where they start from and how far they go, so they are only sent jobs nearby. */
export function TechnicianTravel({ account }: { account: string }) {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [base, setBase] = useState('');
  const [km, setKm] = useState(DEFAULT_TRAVEL_KM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const accept = useCallback((result: { account?: string | null; data: unknown }) => {
    if (result.account !== account) throw new Error('Your technician account changed. Refresh before continuing.');
    const next = readTravel(result.data);
    setSaved(next); setBase(next.base_postcode ?? ''); setKm(next.travel_km ?? DEFAULT_TRAVEL_KM);
  }, [account]);

  const load = useCallback(async (signal?: AbortSignal) => {
    setError('');
    try { accept(await api('/api/v1/technician/travel', { signal })); }
    catch (caught) { if (!signal?.aborted) setError(caught instanceof Error ? caught.message : 'Your distance could not be loaded.'); }
  }, [accept]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => void load(controller.signal));
    return () => controller.abort();
  }, [load]);

  async function save() {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      accept(await api('/api/v1/technician/travel', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': account }, body: JSON.stringify({ base_postcode: base.trim(), travel_km: km }) }));
      setNotice('Saved. This applies to new jobs. Jobs you already have stay with you.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Your distance could not be saved.'); }
    finally { setBusy(false); }
  }

  if (!saved) return error ? <section className="technician-panel"><h2>How far you travel</h2><p role="alert">{error}</p><button type="button" onClick={() => void load()}>Try again</button></section> : null;
  const chosen = saved.base_postcode !== null;
  const choices = [...new Set([...TRAVEL_KM, km])].sort((a, b) => a - b);
  const form = <form onSubmit={event => { event.preventDefault(); void save(); }}>
    <fieldset disabled={busy}>
      <label>Postcode you start from<input value={base} onChange={event => { setNotice(''); setBase(event.currentTarget.value); }} required inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="postal-code" placeholder="5000"/></label>
      <label>Furthest you’ll go<select value={km} onChange={event => { setNotice(''); setKm(Number(event.currentTarget.value)); }}>{choices.map(value => <option key={value} value={value}>{value} km</option>)}</select></label>
    </fieldset>
    <p className="technician-note">Measured in a straight line, so the drive is usually a bit longer. Customers don’t pay a travel fee. They see roughly how far away you are, never your postcode.</p>
    {error && <p role="alert">{error}</p>}
    <button type="submit" disabled={busy}>{busy ? 'Saving…' : chosen ? 'Save changes' : 'Save my distance'}</button>
  </form>;
  return <section className="technician-panel" aria-labelledby="travel-title">
    <h2 id="travel-title">{chosen ? 'How far you travel' : 'Choose how far you travel'}</h2>
    {notice && <p role="status">{notice}</p>}
    {chosen
      ? <><p>Up to {saved.travel_km} km from {saved.base_postcode}</p>
        {saved.in_reach === 0
          ? <p className="technician-price-check" role="alert">None of your service postcodes are this close, so you won’t be sent any jobs. Choose a longer distance or another starting postcode.</p>
          : <p className="technician-note">That covers {saved.in_reach} of your {saved.postcodes} service {saved.postcodes === 1 ? 'postcode' : 'postcodes'}.</p>}
        <details><summary>Change</summary>{form}</details></>
      : <><p>Skycar then only sends you jobs that are close enough. Until you choose, you’re sent jobs from all your service postcodes.</p>{form}</>}
  </section>;
}
