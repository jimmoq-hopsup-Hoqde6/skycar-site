"use client";
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { careJobSummary } from '@/domain/care/my-jobs';
import type { CareRequestSummary } from '@/domain/care/list';
import { fetchJobs, fetchVehicleSet } from '@/features/care/my-jobs';
import type { Vehicle } from '@/features/garage/types';

type Cars = { vehicles: Vehicle[]; latest: Map<string, CareRequestSummary>; complete: boolean };
const JOB_PAGES = 30;

async function loadCars(signal: AbortSignal): Promise<Cars> {
  const vehicles = await fetchVehicleSet(false, signal);
  const latest = new Map<string, CareRequestSummary>();
  let cursor: string | null = null;
  if (!vehicles.length) return { vehicles, latest, complete: true };
  // Newest first, so the first job seen for a car is its latest one.
  for (let page = 0; page < JOB_PAGES; page++) {
    const jobs = await fetchJobs('', cursor, signal, 50);
    for (const job of jobs.items) if (!latest.has(job.vehicle_id)) latest.set(job.vehicle_id, job);
    cursor = jobs.next_cursor;
    if (!cursor || vehicles.every(vehicle => latest.has(vehicle.id))) return { vehicles, latest, complete: true };
  }
  return { vehicles, latest, complete: false };
}

/** The approved business's active Garage cars, each with its latest job and a way to book the next one. */
export function BusinessCars() {
  const [cars, setCars] = useState<Cars | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const controller = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    controller.current?.abort();
    const current = new AbortController(); controller.current = current;
    try { const next = await loadCars(current.signal); if (!current.signal.aborted) { setCars(next); setFailed(false); } }
    catch { if (!current.signal.aborted) { setCars(null); setFailed(true); } }
  }, []);
  useEffect(() => {
    const refresh = () => void load();
    queueMicrotask(refresh);
    window.addEventListener('focus', refresh);
    return () => { window.removeEventListener('focus', refresh); controller.current?.abort(); };
  }, [load]);

  if (failed) return <section className="garage-empty" role="alert"><h2>We couldn’t load your cars</h2><p>Check your connection and try again.</p><button type="button" className="secondary-button" onClick={() => void load()}>Try again</button></section>;
  if (!cars) return <p role="status">Loading your cars…</p>;
  if (!cars.vehicles.length) return <section className="garage-empty"><h2>Add your first car</h2><p>Add each car you look after to your Garage. Then book jobs for them here.</p><Link className="primary-button business-button" href="/garage">Add a car</Link></section>;

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = cars.vehicles.filter(vehicle => {
    const text = [vehicle.make, vehicle.model, vehicle.variant, vehicle.year, vehicle.registration].filter(Boolean).join(' ').toLowerCase();
    return words.every(word => text.includes(word));
  });
  return <section aria-labelledby="business-cars">
    <div className="business-cars-head"><h2 id="business-cars">Your cars ({cars.vehicles.length})</h2><Link className="secondary-button business-button" href="/garage">Add or edit cars</Link></div>
    {cars.vehicles.length > 5 && <label className="business-search">Find a car<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Make, model or plate" /></label>}
    {!shown.length && <p role="status">No car matches “{search}”.</p>}
    <ul className="business-cars">{shown.map(vehicle => {
      const job = cars.latest.get(vehicle.id);
      const name = `${vehicle.make} ${vehicle.model}`;
      return <li key={vehicle.id}>
        <div><h3>{name}{vehicle.year ? ` ${vehicle.year}` : ''}</h3><p className="muted">{vehicle.registration || 'No plate added'}</p></div>
        <p>{job ? <Link href={`/care/journey/${job.id}`}>{job.service === 'repair' ? 'Repair' : 'Cleaning'}: {careJobSummary(job).status}</Link> : cars.complete ? <span className="muted">No jobs yet</span> : <Link href="/garage/jobs">See My Jobs</Link>}</p>
        <Link className="primary-button business-button" href={`/care/request/garage?vehicle=${vehicle.id}`} aria-label={`Book a job for ${name}${vehicle.registration ? `, ${vehicle.registration}` : ''}`}>Book a job</Link>
      </li>;
    })}</ul>
  </section>;
}
