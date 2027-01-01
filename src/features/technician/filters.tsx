"use client";
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, date } from '@/features/care/journey/types';
import { jobTypesFor, readJobTypes } from '@/domain/care/job-types.mjs';
import { DEFAULT_TRAVEL_KM, RADIUS, locationDue, readTravel, reachOf } from '@/domain/technician/travel.mjs';
import { TechnicianJobTypes } from './job-types';
import { TechnicianNav } from './nav';
import './inbox.css';
import './filters.css';

type Saved = ReturnType<typeof readTravel>;
type Answer = { account?: string | null; data: unknown };
const PATH = '/api/v1/technician/travel';
const put = (account: string, body: unknown) => api(PATH, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': account }, body: JSON.stringify(body) });
const message = (caught: unknown, fallback: string) => caught instanceof Error ? caught.message : fallback;

/** Asks the browser, which asks the technician the first time. */
function whereAmI() {
  return new Promise<{ lat: number; lng: number }>((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('This device can’t share a location. Your postcode is used instead.')); return; }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => coords.accuracy > 5000
        ? reject(new Error('Your location isn’t precise enough here. Turn on precise location, or use your postcode.'))
        : resolve({ lat: coords.latitude, lng: coords.longitude }),
      problem => reject(new Error(problem.code === 1
        ? 'Skycar isn’t allowed to use your location. Allow it for this site in your browser or phone settings, or use your postcode.'
        : 'Your location couldn’t be found. Please try again, or use your postcode.')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  });
}

/** A technician who shares their location has it renewed whenever they open these pages. Never asks for permission by itself. */
async function renewed(answer: Answer): Promise<Answer> {
  const saved = readTravel(answer.data);
  if (!answer.account || !locationDue(saved)) return answer;
  try {
    if ((await navigator.permissions.query({ name: 'geolocation' })).state !== 'granted') return answer;
    return await put(answer.account, { location: await whereAmI() });
  } catch { return answer; }
}

const startsFrom = (saved: Saved) => saved.located_at ? 'your location' : saved.base_postcode;

/** In the job inbox: a shared location stays up to date there too, without showing anything. */
export function KeepLocationFresh({ account }: { account: string }) {
  useEffect(() => {
    const controller = new AbortController();
    void api(PATH, { signal: controller.signal }).then(answer => { if (!controller.signal.aborted && answer.account === account) return renewed(answer); }).catch(() => { /* the postcode counts instead */ });
    return () => controller.abort();
  }, [account]);
  return null;
}

/** The short version on the Profile page. */
export function TechnicianFilterSummary({ account }: { account: string }) {
  const [saved, setSaved] = useState<{ travel: Saved; services: string[]; types: string[] | null } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController(), { signal } = controller;
    void (async () => {
      try {
        const [travel, jobs] = await Promise.all([api(PATH, { signal }), api('/api/v1/technician/job-types', { signal })]);
        if (travel.account !== account || jobs.account !== account) return;
        const show = (answer: Answer) => { if (!signal.aborted) { const types = readJobTypes(jobs.data); setSaved({ travel: readTravel(answer.data), services: types.services, types: types.job_types }); } };
        show(travel);
        const latest = await renewed(travel);
        if (latest !== travel) show(latest);
      } catch { if (!signal.aborted) setFailed(true); }
    })();
    return () => controller.abort();
  }, [account]);
  if (!saved && !failed) return null;
  const travel = saved?.travel, ready = !!saved?.types;
  return <section className="technician-panel" aria-labelledby="filters-title">
    <h2 id="filters-title">{saved && !ready ? 'Set your job filters' : 'Your job filters'}</h2>
    {saved && !ready && <p>Skycar won’t send you jobs automatically until you confirm the jobs you can do.</p>}
    {travel && <p>{travel.travel_km === null ? 'Any distance in your service postcodes' : `Up to ${travel.travel_km} km from ${startsFrom(travel)}`}
      {ready && <><br/>{jobTypesFor(saved!.services).filter(type => saved!.types!.includes(type.id)).map(type => type.name).join(' · ')}</>}</p>}
    {travel?.in_reach === 0 && <p className="technician-price-check">None of your service postcodes are this close right now, so you won’t be sent new jobs.</p>}
    {failed && <p>Your filters couldn’t be loaded here.</p>}
    <Link href="/technician/filters">{ready || failed ? 'Change filters' : 'Set my filters'}</Link>
  </section>;
}

/** Where a technician finds work: how far, from where, and which jobs. */
export function TechnicianFilters() {
  const [account, setAccount] = useState('');
  const [saved, setSaved] = useState<Saved | null>(null);
  const [base, setBase] = useState('');
  const [km, setKm] = useState(DEFAULT_TRAVEL_KM);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const owner = useRef('');

  const accept = useCallback((answer: Answer, keepDraft = false) => {
    if (!answer.account || (owner.current && owner.current !== answer.account)) throw new Error('Your technician account changed. Refresh before continuing.');
    const next = readTravel(answer.data);
    owner.current = answer.account; setAccount(answer.account); setSaved(next);
    if (!keepDraft) { setBase(next.base_postcode ?? ''); setKm(next.travel_km ?? DEFAULT_TRAVEL_KM); }
  }, []);

  const load = useCallback(async (signal?: AbortSignal) => {
    setError('');
    try {
      const answer = await api(PATH, { signal });
      accept(answer);
      const latest = await renewed(answer);
      if (latest !== answer && !signal?.aborted) accept(latest, true);
    } catch (caught) { if (!signal?.aborted) setError(message(caught, 'Your filters could not be loaded.')); }
  }, [accept]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => void load(controller.signal));
    return () => controller.abort();
  }, [load]);

  async function change(run: () => Promise<Answer>, done: string, keepDraft = false) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { accept(await run(), keepDraft); setNotice(done); }
    catch (caught) { setError(message(caught, 'Your filters could not be saved.')); }
    finally { setBusy(false); }
  }

  const reach = saved ? reachOf(saved, km) : 0;
  return <main className="technician-shell">
    <TechnicianNav current="/technician/filters"/>
    <header><p className="technician-eyebrow">TECHNICIAN WORKSPACE</p><h1>Job filters</h1><p>Choose which new jobs Skycar sends you. Change them whenever you like; jobs you already have stay with you.</p></header>
    {error && <section className="technician-error" role="alert"><p>{error}</p>{!saved && <button type="button" onClick={() => void load()}>Try again</button>}</section>}
    {notice && <p role="status" className="technician-panel">{notice}</p>}
    {saved && <section className="technician-panel" aria-labelledby="radius-title">
      <h2 id="radius-title">How far you’ll go</h2>
      <form onSubmit={event => { event.preventDefault(); void change(() => put(account, { base_postcode: base.trim(), travel_km: km }), 'Saved. New jobs follow your filters from now on.'); }}>
        <p className="filter-radius" aria-hidden="true">{km} km <small>from {saved.located_at ? 'your location' : base || 'your postcode'}</small></p>
        <label className="filter-slider"><span className="sr-only">Furthest you’ll go, in kilometres</span>
          <input type="range" min={RADIUS.min} max={RADIUS.max} step={RADIUS.step} value={km} disabled={busy} aria-valuetext={`${km} kilometres`} onChange={event => { setNotice(''); setKm(Number(event.currentTarget.value)); }}/></label>
        <div className="filter-ends" aria-hidden="true"><span>{RADIUS.min} km</span><span>{RADIUS.max} km</span></div>
        {saved.distances.length > 0 && (reach === 0
          ? <p className="technician-price-check">None of your service postcodes are this close, so you wouldn’t be sent new jobs.</p>
          : <p>Covers {reach} of your {saved.postcodes} service {saved.postcodes === 1 ? 'postcode' : 'postcodes'}.</p>)}
        <div className="filter-location">
          {saved.sharing
            ? <p><strong>{saved.located_at ? 'Measured from your location' : 'Your location is out of date'}</strong><br/>{saved.located_at ? `Updated ${date(saved.located_at)}` : 'Your postcode counts until you update it.'}</p>
            : <p><strong>Measured from your postcode</strong><br/>Or use where you are right now.</p>}
          <div className="filter-actions">
            <button type="button" disabled={busy} onClick={() => void change(async () => put(account, { location: await whereAmI() }), 'Your radius now starts from your location.', saved.base_postcode !== null)}>{busy ? 'One moment…' : saved.sharing ? 'Update my location' : 'Use my location'}</button>
            {saved.sharing && <button type="button" disabled={busy} onClick={() => void change(() => put(account, { location: null }), 'Location is off and deleted. Your postcode counts now.', true)}>Stop using my location</button>}
          </div>
          <p className="technician-note">Skycar can only see your location while you have it open. It’s renewed when you open your jobs or this page, and your last one counts for 12 hours. After that your postcode counts until you’re back. Customers never see your location.</p>
        </div>
        <label>Your usual postcode<input value={base} onChange={event => { setNotice(''); setBase(event.currentTarget.value); }} required disabled={busy} inputMode="numeric" pattern="[0-9]{4}" maxLength={4} autoComplete="postal-code" placeholder="5000"/></label>
        <p className="technician-note">Distances are in a straight line, so the drive is usually a bit longer. Customers don’t pay a travel fee. On your quotes they see roughly how far away your usual postcode is, never the postcode itself.</p>
        <button type="submit" disabled={busy}>{busy ? 'One moment…' : 'Save distance'}</button>
      </form>
    </section>}
    {account && <TechnicianJobTypes key={account} account={account}/>}
    {account && <section className="technician-panel"><h2>Days and times</h2><p>You’re only sent jobs when you have open hours in the next two weeks.</p><Link href="/technician/availability">Change my hours</Link></section>}
  </main>;
}
