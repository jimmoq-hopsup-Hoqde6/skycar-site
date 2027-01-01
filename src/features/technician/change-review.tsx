"use client";
import { useCallback, useEffect, useState } from 'react';
import { CHECKED_LABELS } from '@/domain/technician/settings.mjs';
import { date } from '@/features/care/journey/types';
import { applicationApi } from './application-api';
import { day } from './membership';

type Details = Record<string, string>;
type Waiting = { id: string; submitted_at: string; details: Details; current: Details };
const shown = (key: string, from: Details) => key === 'insurance_valid_until' ? day(from[key]) : from[key];

/** Staff check new names, ABNs and insurance from technicians who are already approved (D-061). */
export function ChangeReview() {
  const [changes, setChanges] = useState<Waiting[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const list = ((await applicationApi('/api/v1/operations/technician-changes')) as { changes?: unknown } | null)?.changes;
      if (!Array.isArray(list) || list.some(item => typeof item?.id !== 'string' || !item.details || !item.current)) throw new Error('The changes could not be verified. Please refresh.');
      setChanges(list);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'The changes could not be loaded.'); }
  }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  async function decide(id: string, choice: object) {
    if (busy) return;
    setBusy(true); setError('');
    try { await applicationApi('/api/v1/operations/technician-changes', { id, ...choice }); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Please try again.'); }
    await load(); setBusy(false);
  }
  if (!changes?.length && !error) return null;
  return <section aria-labelledby="change-review"><h2 id="change-review">Changed business details</h2>
    {error && <p className="technician-error" role="alert">{error}</p>}
    {changes?.map(({ id, submitted_at, details, current }) => <article className="technician-panel" key={id} aria-label={`Change from ${current.business_name}`}>
      <p className="technician-eyebrow">SENT {date(submitted_at)}</p><h3>{current.business_name}</h3>
      <dl className="application-details">{Object.entries(CHECKED_LABELS).filter(([key]) => details[key] !== undefined).map(([key, label]) => <div key={key} style={{ display: 'contents' }}><dt>{label}</dt>
        <dd>{details[key] === current[key] ? shown(key, details) : <><strong>{shown(key, details)}</strong> (was {shown(key, current)})</>}{key === 'abn' && <> · <a href={`https://abr.business.gov.au/ABN/View?abn=${encodeURIComponent(details.abn)}`} target="_blank" rel="noreferrer">Check on the ABN register</a></>}</dd></div>)}</dl>
      <form onSubmit={event => { event.preventDefault(); void decide(id, { decision: 'approved', checked: true }); }}>
        <label className="technician-check"><input type="checkbox" required disabled={busy}/> I checked what changed: the insurance certificate, and the ABN and name.</label>
        <button type="submit" className="application-submit" disabled={busy}>Approve change</button>
      </form>
      <form onSubmit={event => { event.preventDefault(); void decide(id, { decision: 'declined', note: String(new FormData(event.currentTarget).get('note')) }); }}>
        <label>Reason, shown to the technician<textarea name="note" rows={2} minLength={10} maxLength={500} required disabled={busy}/></label>
        <button type="submit" className="application-secondary" disabled={busy}>Decline change</button>
      </form>
    </article>)}
  </section>;
}
