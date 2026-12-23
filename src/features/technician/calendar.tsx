"use client";
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, JourneyApiError } from '@/features/care/journey/types';
import { dayName, readTechnicianCalendar, spanText, wholeDay, type CalendarDay, type CalendarJob, type TechnicianCalendar as Calendar } from '@/domain/technician/calendar.mjs';
import './calendar.css';

const jobNames: Record<CalendarJob['kind'], string> = {
  offered: 'Time you offered a customer', requested: 'Booking to be confirmed', booked: 'Skycar job', fix: 'Fix visit',
};
const longer: Record<number, number> = { 14: 28, 28: 56, 56: 91 };
type Change = { action: 'block'; from: string; to: string; starts: string | null; ends: string | null } | { action: 'open'; id: string; date: string | null };

function summary(day: CalendarDay) {
  if (day.open.length) return `Open ${day.open.map(spanText).join(', ')}`;
  if (day.blocks.some(wholeDay)) return 'Blocked';
  if (!day.works) return 'Not a working day';
  return day.jobs.some(job => job.kind !== 'offered') ? 'Fully booked' : day.blocks.length ? 'Blocked' : 'Closed';
}
const overlaps = (a: { starts: string; ends: string }, b: { starts: string; ends: string }) => a.starts < b.ends && b.starts < a.ends;

/** The next weeks, day by day. One tap blocks a day; `version` changes when the usual hours are saved. */
export function TechnicianCalendar({ version }: { version: number }) {
  const [calendar, setCalendar] = useState<Calendar | null>(null);
  const [account, setAccount] = useState('');
  const [days, setDays] = useState(14);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState('');
  // A tap repeated after a lost reply sends the same id, so it can't block the same time twice.
  const attempt = useRef<{ body: string; id: string } | null>(null);
  const reads = useRef(0);

  const load = useCallback(async (signal?: AbortSignal) => {
    const read = ++reads.current;
    try {
      const result = await api(`/api/v1/technician/calendar?days=${days}`, { signal });
      if (read !== reads.current) return;
      setCalendar(readTechnicianCalendar(result.data)); setAccount(result.account ?? ''); setError('');
    } catch (caught) {
      if (signal?.aborted || read !== reads.current) return;
      if (caught instanceof JourneyApiError && [401, 403, 404].includes(caught.status)) { setCalendar(null); setAccount(''); setNotice(''); setEditing(''); setError(''); }
      else setError(caught instanceof Error ? caught.message : 'Your calendar could not be loaded.');
    }
  }, [days]);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => { if (document.visibilityState === 'visible') void load(controller.signal); };
    queueMicrotask(() => void load(controller.signal));
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { controller.abort(); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [load, version]);

  async function change(changes: Change[], done: string) {
    if (busy || !account) return;
    setBusy(true); setError(''); setNotice('');
    try {
      for (const next of changes) {
        const body = JSON.stringify(next);
        if (next.action === 'block' && attempt.current?.body !== body) attempt.current = { body, id: crypto.randomUUID() };
        const result = await api(`/api/v1/technician/calendar?days=${days}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': account },
          body: JSON.stringify(next.action === 'block' ? { ...next, id: attempt.current!.id } : next),
        });
        if (result.account !== account) throw new Error('Your technician account changed. Refresh before continuing.');
        attempt.current = null;
        reads.current++;
        setCalendar(readTechnicianCalendar(result.data));
      }
      setEditing(''); setNotice(done);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Your calendar could not be saved.'); }
    finally { setBusy(false); }
  }
  const blockDays = (from: string, to: string) => change([{ action: 'block', from, to, starts: null, ends: null }],
    from === to ? `${dayName(from, 'long')} is blocked.` : `${dayName(from)} to ${dayName(to)} is blocked.`);

  if (!calendar) return error ? <section className="technician-panel"><h2>Your calendar</h2><p role="alert">{error}</p><button type="button" onClick={() => void load()}>Try again</button></section> : null;
  if (!calendar.published) return <section className="technician-panel"><h2>Your calendar</h2><p>Save your usual hours below first. Then you can block days and times here.</p></section>;
  const last = calendar.days[calendar.days.length - 1].date;
  return <section className="technician-panel calendar" aria-labelledby="calendar-title" aria-busy={busy}>
    <h2 id="calendar-title">Your calendar</h2>
    <p>Block any day or time you’re away or on your own jobs. Customers can’t book you then.</p>
    {editing === 'days'
      ? <form className="calendar-form" onSubmit={event => { event.preventDefault(); const form = new FormData(event.currentTarget); void blockDays(String(form.get('from')), String(form.get('to'))); }}>
        <label>First day<input type="date" name="from" required min={calendar.today} defaultValue={calendar.today} /></label>
        <label>Last day<input type="date" name="to" required min={calendar.today} defaultValue={calendar.today} /></label>
        <div><button type="submit" className="calendar-main" disabled={busy}>Block these days</button><button type="button" onClick={() => setEditing('')}>Cancel</button></div>
      </form>
      : <button type="button" disabled={busy} onClick={() => setEditing('days')}>Block several days</button>}
    {error && <p className="calendar-problem" role="alert">{error}</p>}
    <p className="calendar-notice" role="status">{notice}</p>
    <ul className="calendar-days">{calendar.days.map(day => {
      const own = day.blocks.filter(block => block.source === 'skycar'), away = own.filter(wholeDay);
      const held = day.jobs.filter(job => day.blocks.some(block => overlaps(block, job)));
      const first = day.open[0], startsAt = first?.starts ?? '09:00';
      const name = dayName(day.date, 'long');
      return <li key={day.date} className={day.open.length ? 'is-open' : 'is-shut'} aria-label={name}>
        <div className="calendar-row">
          <div><strong>{day.date === calendar.today ? `Today, ${dayName(day.date)}` : dayName(day.date)}</strong><span>{summary(day)}</span></div>
          <div className="calendar-actions">
            {away.length > 0
              ? <button type="button" disabled={busy} aria-label={`Open ${name} again`} onClick={() => void change(away.map(block => ({ action: 'open', id: block.id, date: day.date })), `${name} is open again.`)}>Open again</button>
              : day.works && <>
                <button type="button" className="calendar-main" disabled={busy} aria-label={`Block ${name}`} onClick={() => void blockDays(day.date, day.date)}>Block day</button>
                {editing !== day.date && <button type="button" disabled={busy} aria-label={`Block a time on ${name}`} onClick={() => setEditing(day.date)}>Block a time</button>}
              </>}
          </div>
        </div>
        {(day.jobs.length > 0 || day.blocks.some(block => !wholeDay(block) || block.source === 'google')) && <ul className="calendar-items">
          {day.jobs.map(job => <li key={`${job.kind}-${job.id}`} className={`is-${job.kind}`}><Link href={`/technician/jobs/${job.id}`}>{jobNames[job.kind]}</Link><span>{spanText(job)}</span></li>)}
          {day.blocks.filter(block => !wholeDay(block) || block.source === 'google').map(block => <li key={block.id}>
            <b>{block.source === 'google' ? 'Busy in your Google Calendar' : 'Blocked'}</b><span>{spanText(block)}</span>
            {block.source === 'skycar' && <button type="button" disabled={busy} aria-label={`Remove the block on ${name}, ${spanText(block)}`} onClick={() => void change([{ action: 'open', id: block.id, date: null }], `${name}, ${spanText(block)} is open again.`)}>Remove</button>}
          </li>)}
        </ul>}
        {held.some(job => job.kind !== 'offered') && <p className="calendar-problem">Your Skycar booking this day still stands. Contact Skycar if you can’t make it.</p>}
        {held.some(job => job.kind === 'offered') && <p className="calendar-problem">You offered a customer a time you’ve now blocked. They can’t book it unless you open it again.</p>}
        {editing === day.date && <form className="calendar-form" onSubmit={event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget), starts = String(form.get('starts')).slice(0, 5), ends = String(form.get('ends')).slice(0, 5);
          if (ends <= starts) { setNotice(''); setError('The finish must be after the start.'); return; }
          void change([{ action: 'block', from: day.date, to: day.date, starts, ends }], `${name}, ${spanText({ starts, ends })} is blocked.`);
        }}>
          <label>From<input type="time" name="starts" required defaultValue={startsAt} /></label>
          <label>To<input type="time" name="ends" required defaultValue={first && first.ends !== '24:00' ? first.ends : '17:00'} /></label>
          <div><button type="submit" className="calendar-main" disabled={busy}>Block this time</button><button type="button" onClick={() => setEditing('')}>Cancel</button></div>
        </form>}
      </li>;
    })}</ul>
    {longer[days] && <button type="button" disabled={busy} onClick={() => setDays(longer[days])}>Show days after {dayName(last)}</button>}
  </section>;
}
