"use client";
// Skycar staff pause a technician, or undo it (D-066). Always a person's choice, with the booked jobs in front of them.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { PAUSE_STATES, readPauses } from '@/domain/operations/technician-pause.mjs';
import { applicationApi } from '@/features/technician/application-api';
import './technician-pauses.css';

export type PausedTechnician = ReturnType<typeof readPauses>[number];
const url = '/api/v1/operations/technician-pauses';
const when = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Adelaide' });
const at = (value: string) => when.format(new Date(value));

export function usePauses() {
  const [list, setList] = useState<PausedTechnician[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const latest = useRef(0), locked = useRef(false);
  const ask = useCallback(async (body?: object) => {
    const version = ++latest.current;
    try {
      const next = readPauses((await applicationApi(url, body) as { technicians?: unknown } | null)?.technicians);
      if (version === latest.current) { setList(next); setError(''); }
    } catch (caught) { if (version === latest.current) setError(caught instanceof Error ? caught.message : 'We’re not sure who is paused right now. Please check again.'); }
  }, []);
  useEffect(() => {
    const refresh = () => { if (!locked.current) void ask(); };
    queueMicrotask(refresh);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [ask]);
  const set = useCallback(async (body: object) => {
    if (locked.current) return;
    locked.current = true; setBusy(true);
    await ask(body);
    locked.current = false; setBusy(false);
  }, [ask]);
  return { list, error, busy, set, check: () => void ask() };
}
export type Pauses = ReturnType<typeof usePauses>;

function Jobs({ technician }: { technician: PausedTechnician }) {
  const { jobs, paused } = technician;
  if (!jobs.length) return <p>No booked jobs{paused ? ' left' : ' are affected'}.</p>;
  return <div className="pause-jobs"><strong>{jobs.length === 1 ? '1 booked job' : `${jobs.length} booked jobs`}</strong>
    <p>A pause doesn’t cancel {jobs.length === 1 ? 'it' : 'these'}, so the technician can still turn up. Call {jobs.length === 1 ? 'the customer' : 'each customer'}. Open the job to cancel it or refund it.</p>
    <ul>{jobs.map(job => <li key={job.request_id}><Link href={`/operations/care?request=${encodeURIComponent(job.request_id)}`}>{job.customer ?? 'Customer'}, {job.starts_at && job.state !== 'completed' ? at(job.starts_at) : PAUSE_STATES[job.state].toLowerCase()}</Link>{job.starts_at && !['scheduled', 'completed'].includes(job.state) && <span>{PAUSE_STATES[job.state]}</span>}</li>)}</ul></div>;
}

/** Opening it shows what happens. Nothing changes until the button inside is pressed. */
export function PauseControl({ technician, pauses }: { technician: PausedTechnician; pauses: Pauses }) {
  const { expert_id, business_name: name, paused } = technician;
  if (paused) return <div className="pause-control"><p><strong>Paused</strong> since {at(paused.at)}{paused.by && ` by ${paused.by}`}. Why: {paused.reason}</p>
    <Jobs technician={technician} />
    <details><summary>Undo the pause</summary><p>{name} can get new jobs again. Requests that are still open go back to them, and they send their price again.</p>
      <button type="button" disabled={pauses.busy} onClick={() => void pauses.set({ expert_id, paused: false })}>{pauses.busy ? 'Saving…' : 'Yes, undo the pause'}</button></details></div>;
  return <details className="pause-control"><summary>Pause this technician</summary>
    <p>{name} gets no new jobs, and their prices that nobody has chosen yet are taken back. They see that they are paused, but not why. You can undo this.</p>
    <Jobs technician={technician} />
    <form onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void pauses.set({ expert_id, paused: true, reason: String(new FormData(event.currentTarget).get('reason')).trim() }); }}>
      <label>Why? Only staff see this.<textarea name="reason" required minLength={3} maxLength={1000} rows={2} disabled={pauses.busy} /></label>
      <button type="submit" disabled={pauses.busy}>{pauses.busy ? 'Saving…' : `Yes, pause ${name}`}</button>
    </form></details>;
}

/** The technicians page: everyone. The dashboard: only who is paused, so their booked jobs aren't forgotten. */
export function PauseList({ pauses, onlyPaused = false }: { pauses: Pauses; onlyPaused?: boolean }) {
  const list = pauses.list?.filter(item => !onlyPaused || item.paused);
  if (!pauses.error && !list?.length) return null;
  return <section className="technician-panel" aria-labelledby="pause-title"><h2 id="pause-title">{onlyPaused ? 'Paused technicians' : 'Pause a technician'}</h2>
    {pauses.error && <div role="alert"><p>{pauses.error}</p><button type="button" onClick={pauses.check}>Check again</button></div>}
    {!!list?.length && <ul className="pause-list">{list.map(item => <li key={item.expert_id}><h3>{item.business_name}</h3><PauseControl key={String(!!item.paused)} technician={item} pauses={pauses} />
      {!onlyPaused && !!item.before.length && <details><summary>Earlier pauses</summary>{item.before.map(pause => <p key={pause.at}>{at(pause.at)}{pause.by && ` by ${pause.by}`}: {pause.reason} Undone {at(pause.ended_at)}{pause.ended_by && ` by ${pause.ended_by}`}.</p>)}</details>}</li>)}</ul>}
  </section>;
}
export function PauseReview() { return <PauseList pauses={usePauses()} />; }
