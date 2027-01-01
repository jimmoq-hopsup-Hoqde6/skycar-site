"use client";
// The technician's week: what it pays, every booked job, and free or blocked time. One tap blocks a day (docs/TECHNICIAN_CALENDAR.md).
import { reloadOldPage } from '@/features/app-version';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode, type TouchEvent } from 'react';
import { api, JourneyApiError, money } from '@/features/care/journey/types';
import { addDays, clockTime, dayName, jobName, readTechnicianWeek, spanText, weekPay, weekTitle, wholeDay, type Span, type TechnicianWeek, type WeekDay, type WeekJob } from '@/domain/technician/calendar.mjs';
import { TechnicianNav } from './nav';
import './inbox.css';
import './week-calendar.css';

type Change = { action: 'block'; from: string; to: string; starts: string | null; ends: string | null } | { action: 'open'; id: string; date: string | null };
type Editing = { date: string; starts: string; ends: string } | 'days' | null;
const notes: Record<WeekJob['kind'], string> = {
  offered: 'Time you offered', requested: 'Not confirmed yet', booked: '', started: 'Work started', done: 'Finished',
  cancelling: 'Cancellation being checked', fix: 'Fix visit',
};
const paidNotes = { waiting: 'Not paid yet', held: 'Customer paid', sent: 'Sent to you' };
const dollars = (cents: number) => money(cents).replace('.00', '');
const overlaps = (a: Span, b: Span) => a.starts < b.ends && b.starts < a.ends;
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const mondayOf = (date: string) => addDays(date, -((new Date(date).getUTCDay() + 6) % 7));
const adelaideToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Adelaide' }).format(new Date());
const SWIPE = 60, NOTICE_MS = 5000;

/** Part of a day in the strip at the top, from the earliest to the latest hour of that week. */
function bar(span: Span, [from, to]: readonly [number, number]): CSSProperties {
  const start = Math.max(minutes(span.starts), from), end = Math.min(minutes(span.ends), to);
  return { top: `${(start - from) / (to - from) * 100}%`, height: `${Math.max(end - start, 0) / (to - from) * 100}%` };
}

export function WeekCalendar() {
  const [weeks, setWeeks] = useState<Record<string, TechnicianWeek>>({});
  const [monday, setMonday] = useState('');
  const [account, setAccount] = useState('');
  const [status, setStatus] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<Editing>(null);
  const [turn, setTurn] = useState('');
  // A tap repeated after a lost reply sends the same id, so it can't block the same time twice.
  const attempt = useRef<{ body: string; id: string } | null>(null);
  const reads = useRef(0);
  const owner = useRef('');
  const touch = useRef<{ x: number; y: number } | null>(null);

  const forget = useCallback(() => { owner.current = ''; setWeeks({}); setAccount(''); setNotice(''); setEditing(null); }, []);
  const load = useCallback(async (date: string, signal?: AbortSignal) => {
    const read = ++reads.current;
    try {
      const result = await api(`/api/v1/technician/calendar?week=${date}`, { signal });
      if (read !== reads.current) return;
      const next = readTechnicianWeek(result.data), who = result.account ?? '';
      // Another technician signed in on this phone: nothing of the last one stays.
      setWeeks(current => ({ ...(owner.current === who ? current : {}), [next.monday]: next }));
      owner.current = who; setAccount(who); setError(''); setStatus(0);
    } catch (caught) {
      if (signal?.aborted || read !== reads.current) return;
      if (!(caught instanceof JourneyApiError) && reloadOldPage()) return;
      if (caught instanceof JourneyApiError) { setStatus(caught.status); if ([401, 403, 404].includes(caught.status)) forget(); }
      setError(caught instanceof Error ? caught.message : 'Your calendar could not be loaded.');
    }
  }, [forget]);

  useEffect(() => { queueMicrotask(() => setMonday(current => current || mondayOf(adelaideToday()))); }, []);
  useEffect(() => {
    if (!monday) return;
    const controller = new AbortController();
    const refresh = () => { if (document.visibilityState === 'visible') void load(monday, controller.signal); };
    queueMicrotask(() => void load(monday, controller.signal));
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { controller.abort(); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [monday, load]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  function show(next: string) {
    if (!monday || next === monday || busy) return;
    setTurn(next > monday ? 'is-next' : 'is-previous'); setEditing(null); setNotice(''); setError(''); setMonday(next);
  }
  function swipe(event: TouchEvent) {
    const start = touch.current, end = event.changedTouches[0];
    touch.current = null;
    if (!start || !end) return;
    const x = end.clientX - start.x, y = end.clientY - start.y;
    if (Math.abs(x) > SWIPE && Math.abs(x) > Math.abs(y) * 2) show(addDays(monday, x < 0 ? 7 : -7));
  }

  async function change(changes: Change[], done: string) {
    if (busy || !account) return;
    setBusy(true); setError(''); setNotice('');
    try {
      for (const next of changes) {
        const body = JSON.stringify(next);
        if (next.action === 'block' && attempt.current?.body !== body) attempt.current = { body, id: crypto.randomUUID() };
        reads.current++;
        const result = await api(`/api/v1/technician/calendar?week=${monday}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': account },
          body: JSON.stringify(next.action === 'block' ? { ...next, id: attempt.current!.id } : next),
        });
        if (result.account !== account) throw new Error('Your technician account changed. Refresh before continuing.');
        attempt.current = null;
        const saved = readTechnicianWeek(result.data);
        // A block can cover other weeks too, so those are read again when they are opened.
        reads.current++;
        setWeeks({ [saved.monday]: saved });
      }
      setEditing(null); setNotice(done);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Your calendar could not be saved.'); }
    finally { setBusy(false); }
  }
  const blockDays = (from: string, to: string) => change([{ action: 'block', from, to, starts: null, ends: null }],
    from === to ? `${dayName(from, 'long')} is blocked.` : `${dayName(from)} to ${dayName(to)} is blocked.`);

  const week = weeks[monday], thisWeek = mondayOf(week?.today ?? adelaideToday());
  const signedOut = [401, 403, 404].includes(status);
  const list = (days: WeekDay[]) => <ol className="week-days">{days.map(day => <Day key={day.date} day={day} today={week.today} busy={busy} editing={editing} onEdit={setEditing} onBlock={blockDays}
    onChange={change} onWrong={message => { setNotice(''); setError(message); }} />)}</ol>;
  const earlier = monday === thisWeek && week ? week.days.filter(day => day.date < week.today) : [];
  return <main className="week-page" onTouchStart={event => { const first = event.touches[0]; touch.current = event.touches.length === 1 ? { x: first.clientX, y: first.clientY } : null; }} onTouchEnd={swipe}>
    <TechnicianNav current="/technician/calendar" />
    <header className="week-header">
      <h1>{monday ? weekTitle(monday) : 'Your calendar'}</h1>
      <div>
        {monday && monday !== thisWeek && <button type="button" className="week-pill" onClick={() => show(thisWeek)}>Today</button>}
        <button type="button" className="week-arrow" aria-label="Week before" disabled={!monday || busy} onClick={() => show(addDays(monday, -7))}><Arrow back /></button>
        <button type="button" className="week-arrow" aria-label="Week after" disabled={!monday || busy} onClick={() => show(addDays(monday, 7))}><Arrow /></button>
      </div>
    </header>
    {error && <div className={`week-problem ${week ? 'week-toast' : ''}`} role="alert"><p>{error}</p>{signedOut
      ? <Link href="/auth/sign-in?next=%2Ftechnician%2Fcalendar">Sign in as a technician</Link>
      : !week && <button type="button" className="week-pill" onClick={() => void load(monday)}>Try again</button>}</div>}
    <p className={`week-toast ${notice ? '' : 'is-empty'}`} role="status">{notice}</p>
    {!week && !error && <p className="week-loading" role="status">Opening your week…</p>}
    {week && <div key={monday} className={`week ${turn}`} aria-busy={busy}>
      <Pay week={week} past={monday < thisWeek} />
      <Strip week={week} />
      <Waiting week={week} />
      {!week.published && <p className="week-line"><span>Set your usual hours and customers can book you.</span><Link href="/technician/availability">Set hours</Link></p>}
      {earlier.length > 0 && <details className="week-earlier"><summary>Earlier this week</summary>{list(earlier)}</details>}
      {list(week.days.slice(earlier.length))}
      {week.published && <footer className="week-footer">
        {editing === 'days'
          ? <form className="week-form" onSubmit={event => { event.preventDefault(); const form = new FormData(event.currentTarget); void blockDays(String(form.get('from')), String(form.get('to'))); }}>
            <label>First day<input type="date" name="from" required min={week.today} defaultValue={monday > week.today ? monday : week.today} /></label>
            <label>Last day<input type="date" name="to" required min={week.today} defaultValue={monday > week.today ? monday : week.today} /></label>
            <div><button type="submit" className="week-pill is-main" disabled={busy}>Block these days</button><button type="button" className="week-pill" onClick={() => setEditing(null)}>Cancel</button></div>
          </form>
          : <button type="button" className="week-pill" disabled={busy} onClick={() => setEditing('days')}>Block several days</button>}
        <Link href="/technician/availability">Usual hours</Link>
      </footer>}
    </div>}
  </main>;
}

const Arrow = ({ back }: { back?: boolean }) => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={back ? 'm15 5-7 7 7 7' : 'm9 5 7 7-7 7'} /></svg>;

function goTo(date: string) {
  const day = document.getElementById(`day-${date}`);
  day?.closest('details')?.setAttribute('open', '');
  day?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/** Only confirmed work, at what the technician is really paid. Nothing here is a forecast. */
function Pay({ week, past }: { week: TechnicianWeek; past: boolean }) {
  const { jobs, cents, unpaid_cents } = weekPay(week), { gst, ready, reserve_percent } = week.terms;
  const free = week.days.some(day => day.open.length);
  const each = [gst ? 'GST included' : '', reserve_percent ? `after the ${reserve_percent}% kept for your warranty reserve` : ''].filter(Boolean).join(', ');
  return <section className={`week-pay ${jobs ? '' : 'is-empty'}`} aria-label="Your pay this week">
    {jobs ? <>
      <p>{past ? 'Your pay for that week' : 'You’re booked for'}</p>
      <strong>{dollars(cents)}</strong>
      <p>{jobs === 1 ? '1 job' : `${jobs} jobs`}{each && ` · ${each}`}</p>
      <small>{reserve_percent ? 'Customers pay our fee on top of your price.' : 'You keep your full price. Customers pay our fee on top.'}{unpaid_cents > 0 && ` ${unpaid_cents === cents ? 'The customer hasn’t' : `${dollars(unpaid_cents)} of this hasn’t been`} paid yet.`}</small>
    </> : <><p>{past ? 'No Skycar jobs that week' : 'No jobs booked this week yet'}</p>{free && <small>Your free time is open to customers. We let you know when a job comes in.</small>}</>}
    {!ready && jobs > 0 && <Link href="/technician/payouts">Set up your payouts to get paid</Link>}
  </section>;
}

function Strip({ week }: { week: TechnicianWeek }) {
  const times = week.days.flatMap(day => [...day.jobs, ...day.open, ...day.blocks.filter(block => !wholeDay(block))]);
  const range = [Math.min(480, ...times.map(item => minutes(item.starts))), Math.max(1020, ...times.map(item => minutes(item.ends)))] as const;
  return <div className="week-strip-box">
    <ol className="week-strip">{week.days.map(day => {
      const jobs = day.jobs.filter(job => job.kind !== 'offered').length, blocked = day.blocks.some(wholeDay);
      return <li key={day.date}><button type="button" aria-current={day.date === week.today ? 'date' : undefined} className={day.date < week.today ? 'is-past' : undefined}
        aria-label={`Go to ${dayName(day.date, 'long')}${jobs ? `, ${jobs === 1 ? '1 job' : `${jobs} jobs`}` : blocked ? ', blocked' : ''}`}
        onClick={() => goTo(day.date)}>
        <span>{new Intl.DateTimeFormat('en-AU', { weekday: 'short', timeZone: 'UTC' }).format(new Date(day.date))}</span>
        <b>{Number(day.date.slice(8))}</b>
        <i className={blocked ? 'is-blocked' : undefined} aria-hidden="true">
          {!blocked && day.open.map(item => <i key={`o${item.starts}`} className="is-free" style={bar(item, range)} />)}
          {!blocked && day.blocks.map(item => <i key={item.id} className="is-blocked" style={bar(item, range)} />)}
          {day.jobs.filter(job => job.kind !== 'offered').map(job => <i key={`${job.kind}${job.id}`} className="is-job" style={bar(job, range)} />)}
        </i>
      </button></li>;
    })}</ol>
    <p className="week-key" aria-hidden="true"><span><i className="is-job" />Booked</span><span><i className="is-free" />Free</span><span><i className="is-blocked" />Blocked</span></p>
  </div>;
}

function Waiting({ week: { untimed, requests } }: { week: TechnicianWeek }) {
  return <>
    {untimed.length > 0 && <p className="week-line"><span>{untimed.length === 1 ? '1 booking has no time yet' : `${untimed.length} bookings have no time yet`}</span>
      <Link href={untimed.length === 1 ? `/technician/jobs/${untimed[0]}` : '/technician/jobs'}>Set a time</Link></p>}
    {requests > 0 && <p className="week-line"><span>{requests === 1 ? '1 customer wants a price' : `${requests} customers want a price`}</span><Link href="/technician/jobs">Send your price</Link></p>}
  </>;
}

type DayProps = {
  day: WeekDay; today: string; busy: boolean; editing: Editing; onEdit: (next: Editing) => void;
  onBlock: (from: string, to: string) => void; onChange: (changes: Change[], done: string) => void; onWrong: (message: string) => void;
};
function Day({ day, today, busy, editing, onEdit, onBlock, onChange, onWrong }: DayProps) {
  const name = dayName(day.date, 'long'), past = day.date < today, isToday = day.date === today;
  const away = day.blocks.filter(block => block.source === 'skycar' && wholeDay(block)), blocked = day.blocks.some(wholeDay);
  const held = past ? [] : day.jobs.filter(job => job.kind !== 'done' && day.blocks.some(block => overlaps(block, job)));
  const form = editing && editing !== 'days' && editing.date === day.date ? editing : null;
  const rows: { at: string; key: string; row: ReactNode }[] = [
    ...day.jobs.map(job => ({ at: job.starts, key: `${job.kind}${job.id}${job.starts}`, row: <Job job={job} /> })),
    ...day.blocks.filter(block => !wholeDay(block) || block.source === 'google').map(block => ({ at: block.starts, key: block.id, row: <div className="week-blocked">
      <span><b>{block.source === 'google' ? 'Busy in your Google Calendar' : 'Blocked'}</b>{spanText(block)}</span>
      {block.source === 'skycar' && !past && <button type="button" disabled={busy} aria-label={`Open ${name}, ${spanText(block)} again`} onClick={() => onChange([{ action: 'open', id: block.id, date: null }], `${name}, ${spanText(block)} is open again.`)}>Open again</button>}
    </div> })),
    ...(past ? [] : day.open).map(gap => ({ at: gap.starts, key: `free${gap.starts}`, row: <button type="button" className="week-free" disabled={busy}
      aria-label={`Block a time on ${name}, free ${spanText(gap)}`} onClick={() => onEdit({ date: day.date, starts: gap.starts, ends: gap.ends === '24:00' ? '23:59' : gap.ends })}>
      <span><b>Free</b>{spanText(gap)}</span><em>Block a time</em></button> })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return <li id={`day-${day.date}`} aria-label={name} className={`${isToday ? 'is-today' : ''} ${past ? 'is-past' : ''}`}>
    <div className="week-day-head">
      <h2>{new Intl.DateTimeFormat('en-AU', { weekday: 'long', timeZone: 'UTC' }).format(new Date(day.date))} <span>{Number(day.date.slice(8))}</span>{isToday && <em>Today</em>}</h2>
      {past ? null : away.length > 0
        ? <button type="button" className="week-pill" disabled={busy} aria-label={`Open ${name} again`} onClick={() => onChange(away.map(block => ({ action: 'open', id: block.id, date: day.date })), `${name} is open again.`)}>Open again</button>
        : day.works && !blocked && <button type="button" className="week-pill" disabled={busy} aria-label={`Block ${name}`} onClick={() => onBlock(day.date, day.date)}>Block day</button>}
    </div>
    {away.length > 0 && <p className="week-off is-blocked">Blocked all day</p>}
    {rows.length > 0 && <ul>{rows.map(({ key, row }) => <li key={key}>{row}</li>)}</ul>}
    {!rows.length && !blocked && <p className="week-off">{past ? 'No jobs' : day.works ? 'Nothing left today' : 'Day off'}</p>}
    {held.some(job => job.kind !== 'offered') && <p className="week-problem">Your Skycar booking this day still stands. Contact Skycar if you can’t make it.</p>}
    {held.some(job => job.kind === 'offered') && <p className="week-problem">You offered a customer a time you’ve now blocked. They can’t book it unless you open it again.</p>}
    {form && <form key={form.starts} className="week-form" onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget), starts = String(data.get('starts')).slice(0, 5), ends = String(data.get('ends')).slice(0, 5);
      if (ends <= starts) { onWrong('The finish must be after the start.'); return; }
      onChange([{ action: 'block', from: day.date, to: day.date, starts, ends }], `${name}, ${spanText({ starts, ends })} is blocked.`);
    }}>
      <label>From<input type="time" name="starts" required defaultValue={form.starts} /></label>
      <label>To<input type="time" name="ends" required defaultValue={form.ends} /></label>
      <div><button type="submit" className="week-pill is-main" disabled={busy}>Block this time</button><button type="button" className="week-pill" onClick={() => onEdit(null)}>Cancel</button></div>
    </form>}
  </li>;
}

function Job({ job }: { job: WeekJob }) {
  const note = notes[job.kind];
  return <Link href={`/technician/jobs/${job.id}`} className={`week-job is-${job.kind}`}>
    <span className="week-time"><b>{clockTime(job.starts)}</b><small>to {clockTime(job.ends)}</small></span>
    <span className="week-what"><b>{jobName(job)}</b><span>{job.vehicle}</span><span>{/^\d{4}$/.test(job.place) ? `Postcode ${job.place}` : job.place}</span>{note && <em>{note}</em>}</span>
    {job.pay_cents !== null && <span className="week-amount"><b>{dollars(job.pay_cents)}</b>{job.paid && job.kind !== 'requested' && <small>{paidNotes[job.paid]}</small>}</span>}
  </Link>;
}
