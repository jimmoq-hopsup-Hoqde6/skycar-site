'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { describeTechnicianProfile, readTechnicianProfile, type TechnicianProfile } from '@/domain/care/technician-profile.mjs';
import { TechnicianProfileFacts } from './journey/technician-profile';
import { api, date, type AskedFirst } from './journey/types';
import './request-form.css';
import './journey/journey.css';
import './saved-technicians.css';

type SavedTechnician = { expert_id: string; name: string; can_take: boolean | null; profile?: TechnicianProfile };

async function readSaved(query: string, signal: AbortSignal): Promise<SavedTechnician[]> {
  const { data } = await api('/api/v1/care/saved-technicians' + query, { signal });
  if (!Array.isArray(data?.technicians)) throw new Error('We couldn’t load your technicians. Please try again.');
  return data.technicians.filter((item: SavedTechnician) => typeof item?.expert_id === 'string' && typeof item.name === 'string')
    .map((item: SavedTechnician) => ({ expert_id: item.expert_id, name: item.name, can_take: item.can_take, profile: readTechnicianProfile(item.profile) }));
}

/** Shown while booking, only to customers who have kept a technician. Choosing nobody is the normal flow. */
export function SavedTechnicianChoice({ service, postcode, value, onChange }: { service: string; postcode: string; value: string; onChange: (expert: string) => void }) {
  const query = /^\d{4}$/.test(postcode) ? `?service=${service}&postcode=${postcode}` : '';
  const [loaded, setLoaded] = useState<{ query: string; technicians: SavedTechnician[] } | null>(null);
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    // Without an answer the choice simply isn't offered: the request goes to every matching technician.
    readSaved(query, controller.signal).then(technicians => setLoaded({ query, technicians }), () => undefined);
    return () => controller.abort();
  }, [query]);
  if (!query || loaded?.query !== query || !loaded.technicians.length) return null;
  return <fieldset className="saved-choice">
    <legend>Who should we ask?</legend>
    <label><input type="radio" name="saved_choice" checked={!value} onChange={() => onChange('')}/><span><strong>All matching technicians</strong><small>Compare quotes from everyone who can do it.</small></span></label>
    {loaded.technicians.map(item => {
      const facts = item.profile && describeTechnicianProfile(item.profile);
      return <label key={item.expert_id} data-off={!item.can_take}><input type="radio" name="saved_choice" disabled={!item.can_take} checked={value === item.expert_id} onChange={() => onChange(item.expert_id)}/>
        <span><strong>{item.name} first</strong><small>{!item.can_take ? 'Not available for this job right now.' : facts ? `Your saved technician · ${facts.rating ? `★ ${facts.rating} · ` : ''}${facts.jobs}` : 'Your saved technician'}</small></span></label>;
    })}
    <p className="care-help">If your technician can’t do it or doesn’t answer within 2 hours (counted from 8 am to 6 pm), we ask everyone else.</p>
  </fieldset>;
}

/** On a request where the customer asked their saved technician first. */
export function AskedFirstPanel({ id, account, asked, quoted, onChanged }: { id: string; account: string; asked: AskedFirst; quoted: boolean; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function askEveryone() {
    setBusy(true); setError('');
    try {
      await api(`/api/v1/care/journey/${id}/ask-everyone`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account }) });
      await onChanged();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'We couldn’t ask other technicians. Please try again.'); }
    finally { setBusy(false); }
  }
  if (!asked.waiting) return <section className="journey-panel" aria-label="Your saved technician"><p role="status">{asked.until === null
    ? `${asked.name} isn’t available for this job right now, so we’ve asked other technicians who can do it.`
    : `We’ve asked other technicians as well as ${asked.name}.`}</p></section>;
  return <section className="journey-panel" aria-label="Your saved technician">
    <p className="eyebrow">YOUR SAVED TECHNICIAN</p>
    <h2>{quoted ? `${asked.name} has sent you a quote` : `You asked ${asked.name} first`}</h2>
    <p>{quoted ? 'Choose it below, or ask other technicians too if you’d like to compare.'
      : <>{asked.until ? <>They have until {date(asked.until)} to answer. </> : null}If they can’t do it or don’t answer, we’ll ask every technician who can.</>}</p>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="journey-text-button" disabled={busy} onClick={() => void askEveryone()}>{busy ? 'Asking…' : 'Ask other technicians too'}</button>
  </section>;
}

/** The customer's list. */
export function SavedTechnicians() {
  const [technicians, setTechnicians] = useState<SavedTechnician[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback((signal: AbortSignal) => readSaved('', signal).then(list => { setTechnicians(list); setError(''); },
    caught => { if (!signal.aborted) setError(caught instanceof Error ? caught.message : 'We couldn’t load your technicians.'); }), []);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);
  async function remove(expert: string) {
    setBusy(true); setError('');
    try {
      await api('/api/v1/care/saved-technicians', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expert_id: expert }) });
      setTechnicians(list => list?.filter(item => item.expert_id !== expert) ?? null);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'We couldn’t remove them. Please try again.'); }
    finally { setBusy(false); }
  }
  return <main className="journey-shell saved-technicians">
    <nav className="journey-nav"><Link className="care-entry-wordmark" href="/">skycar<span>●</span></Link><Link href="/garage/jobs">My Jobs</Link></nav>
    <header className="journey-header"><p className="eyebrow">SAVED FOR NEXT TIME</p><h1>Your technicians</h1><p>When you book again, you can ask one of them first.</p></header>
    {error && <p className="care-entry-warning" role="alert">{error}</p>}
    {!technicians ? !error && <p role="status">Loading your technicians…</p> : !technicians.length
      ? <section className="journey-panel"><h2>Nobody saved yet</h2><p>After a finished job, choose “Keep this technician for your next service”. If you saved someone without an account, open this page in the same browser. If you were signed in, <Link href="/auth/sign-in?next=%2Fcare%2Ftechnicians">sign in</Link>.</p></section>
      : <>{technicians.map(item => <section className="journey-panel" key={item.expert_id} aria-label={item.name}>
        <h2>{item.name}</h2>{item.profile && <TechnicianProfileFacts profile={item.profile}/>}
        <div className="saved-actions"><Link className="technician-profile-link" href={`/care/technicians/${item.expert_id}/reviews`}>Profile and reviews</Link>
          <button type="button" className="journey-text-button" disabled={busy} onClick={() => void remove(item.expert_id)} aria-label={`Remove ${item.name}`}>Remove</button></div>
      </section>)}<Link className="care-entry-button" href="/care/request">Book a service</Link></>}
  </main>;
}
