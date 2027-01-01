"use client";
// What customers reported about their technician (D-065), for Skycar staff only.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { readReports, REPORT_REASONS } from '@/domain/care/technician-report.mjs';
import { applicationApi } from '@/features/technician/application-api';
import { PauseControl, PauseList, usePauses } from './technician-pauses';

type Reports = ReturnType<typeof readReports>;
type Report = Reports['items'][number];
const url = '/api/v1/operations/technician-reports';
const when = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Australia/Adelaide' });

function Facts({ item }: { item: Report }) {
  return <><strong>{REPORT_REASONS[item.reason]}</strong>
    <p>About {item.technician}, reported {when.format(new Date(item.reported_at))}{item.others > 0 && `. ${item.others === 1 ? 'There is 1 other report' : `There are ${item.others} other reports`} about this technician`}.</p>
    {item.details ? <p className="dashboard-words">“{item.details}”</p> : <p className="technician-note">The customer didn’t add any words.</p>}</>;
}

export function TechnicianReports({ onOpen }: { onOpen: (open: number | null) => void }) {
  const [data, setData] = useState<Reports | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState('');
  const pauses = usePauses();
  const latest = useRef(0);
  const ask = useCallback(async (body?: { id: string; note: string }) => {
    const version = ++latest.current;
    try {
      const next = readReports(await applicationApi(url, body));
      if (version !== latest.current) return;
      setData(next); setError(''); onOpen(next.open);
    } catch (caught) {
      if (version !== latest.current) return;
      setError(caught instanceof Error ? caught.message : 'Reports about technicians could not be checked. Please try again.');
      if (!body) onOpen(null);
    }
  }, [onOpen]);
  useEffect(() => {
    const refresh = () => void ask();
    queueMicrotask(refresh);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [ask]);

  async function close(event: FormEvent<HTMLFormElement>, id: string) {
    event.preventDefault();
    if (saving) return;
    setSaving(id);
    await ask({ id, note: String(new FormData(event.currentTarget).get('note')) });
    setSaving('');
  }

  const open = data?.items.filter(item => item.closed_at === null) ?? [], closed = data?.items.filter(item => item.closed_at !== null) ?? [];
  return <><section id="reports" className={`technician-panel${open.length ? ' dashboard-urgent' : ''}`} aria-labelledby="dashboard-reports">
    <h2 id="dashboard-reports">{open.length ? `${open.length} ${open.length === 1 ? 'customer report' : 'customer reports'} about a technician` : 'Reports about technicians'}</h2>
    {error && <div role="alert"><p>{error}</p><button type="button" onClick={() => void ask()}>Check again</button></div>}
    {data && !open.length && <p>No open reports.</p>}
    {!!open.length && <><p>Call the customer before you say anything to the technician. The technician can’t see that there is a report.</p>
      <ul className="dashboard-open">{open.map(item => <li key={item.id}><Facts item={item} />
        <Link href={`/operations/care?request=${encodeURIComponent(item.request_id)}`}>Open this job and the customer’s details</Link>
        {(() => {
          const technician = pauses.list?.find(other => other.expert_id === item.expert_id);
          return technician && (technician.paused ? <p><strong>{item.technician} is paused.</strong> See below.</p> : <PauseControl technician={technician} pauses={pauses} />);
        })()}
        <form className="dashboard-close" onSubmit={event => void close(event, item.id)}>
          <label>What did you do about it?<textarea name="note" required minLength={3} maxLength={2000} rows={2} disabled={!!saving} /></label>
          <button type="submit" disabled={!!saving}>{saving === item.id ? 'Saving…' : 'Mark as dealt with'}</button>
        </form></li>)}</ul></>}
    <p className="technician-note">New reports show up only here. Skycar doesn’t send an email about them, so look at this page every day.</p>
    {!!closed.length && <details><summary>Dealt with</summary><ul className="dashboard-open">{closed.map(item => <li key={item.id}><Facts item={item} />
      <p>Closed {when.format(new Date(item.closed_at!))}: {item.note}</p></li>)}</ul></details>}
  </section>
    <PauseList pauses={pauses} onlyPaused /></>;
}
