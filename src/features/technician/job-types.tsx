"use client";
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/features/care/journey/types';
import { jobTypesFor, readJobTypes } from '@/domain/care/job-types.mjs';

type Saved = { services: string[]; job_types: string[] | null };

/** Technicians confirm the jobs they can do before any are sent to them, and can change it at any time. */
export function TechnicianJobTypes({ account }: { account: string }) {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const accept = useCallback((result: { account?: string | null; data: unknown }) => {
    if (result.account !== account) throw new Error('Your technician account changed. Refresh before continuing.');
    const next = readJobTypes(result.data);
    setSaved(next);
    // Everything starts ticked, so a technician only takes off what they don't do.
    setTicked(next.job_types ?? jobTypesFor(next.services).map(type => type.id));
  }, [account]);

  const load = useCallback(async (signal?: AbortSignal) => {
    setError('');
    try { accept(await api('/api/v1/technician/job-types', { signal })); }
    catch (caught) { if (!signal?.aborted) setError(caught instanceof Error ? caught.message : 'Your job types could not be loaded.'); }
  }, [accept]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => void load(controller.signal));
    return () => controller.abort();
  }, [load]);

  async function save() {
    if (busy) return;
    if (!ticked.length) { setNotice(''); setError('Choose at least one kind of job you can do.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      accept(await api('/api/v1/technician/job-types', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': account }, body: JSON.stringify({ job_types: ticked }) }));
      setNotice('Saved. Skycar only sends you new jobs that match.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Your job types could not be saved.'); }
    finally { setBusy(false); }
  }

  if (!saved) return error ? <section className="technician-panel"><h2>Jobs you can do</h2><p role="alert">{error}</p><button type="button" onClick={() => void load()}>Try again</button></section> : null;
  const confirmed = saved.job_types !== null;
  const form = <form onSubmit={event => { event.preventDefault(); void save(); }}>
    <fieldset disabled={busy}><legend className="technician-note">Untick anything you don’t do.</legend>
      {jobTypesFor(saved.services).map(type => <label className="technician-check" key={type.id}>
        <input type="checkbox" checked={ticked.includes(type.id)} onChange={event => { const on = event.currentTarget.checked; setNotice(''); setTicked(current => on ? [...current, type.id] : current.filter(id => id !== type.id)); }}/>
        <span><strong>{type.name}</strong><br/>{type.description}</span>
      </label>)}
    </fieldset>
    {error && <p role="alert">{error}</p>}
    <button type="submit" disabled={busy}>{busy ? 'Saving…' : confirmed ? 'Save changes' : 'Confirm my jobs'}</button>
  </form>;
  return <section className="technician-panel" aria-labelledby="job-types-title">
    <h2 id="job-types-title">{confirmed ? 'Jobs you can do' : 'Confirm the jobs you can do'}</h2>
    {notice && <p role="status">{notice}</p>}
    {confirmed
      ? <><p>{jobTypesFor(saved.services).filter(type => saved.job_types!.includes(type.id)).map(type => type.name).join(' · ')}</p><details><summary>Change</summary>{form}</details></>
      : <><p>Skycar won’t send you jobs automatically until you confirm this.</p>{form}</>}
  </section>;
}
