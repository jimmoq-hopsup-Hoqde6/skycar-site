"use client";
// After the customer has chosen: the two agree on the day and time, next to their chat (D-034). One suggests a time, the
// other accepts it or suggests another. Accepting confirms the booking.
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { adelaideInstant, adelaideWall, JOB_LENGTHS, LAST_DAY_MS, readTimeView, slot, WORKDAY } from '@/domain/care/agree-time.mjs';
import { waitTime, type Wait } from '@/domain/care/wait.mjs';
import { useKeepChecking } from '@/features/care/keep-checking';
import { repliesChanged } from '@/features/care/replies/signals';
import { api, clock, dateRange, JourneyApiError, shortName } from './types';
import './agree-time.css';

type View = ReturnType<typeof readTimeView>;
type Command = { action: 'offer' | 'book'; id: string; starts_at: string; ends_at: string } | { action: 'accept'; id: string };
type Props = { role: 'customer' | 'technician'; id: string; account: string; name: string; revision: number;
  /** For the customer: when to expect the technician's answer. */
  wait?: Wait;
  /** For the customer: the price they pay as soon as the time is agreed. */
  price?: string; onAgreed: () => void; children?: ReactNode };
const REFRESH_MS = 8000;
/** Until the times load, both can still suggest one themselves. The server checks it like any other. */
const UNKNOWN: View = { open: true, offer: null, minutes: 180, suggestions: [] };
export const STARTS = Array.from({ length: 29 }, (_, index) => `${String(6 + Math.floor(index / 2)).padStart(2, '0')}:${index % 2 ? '30' : '00'}`);
export const startLabel = (value: string) => { const hour = Number(value.slice(0, 2)); return `${hour % 12 || 12}:${value.slice(3)} ${hour < 12 ? 'am' : 'pm'}`; };
const lengthLabel = (minutes: number) => { const hours = minutes / 60; return minutes < 60 ? `${minutes} minutes` : `${hours} hour${hours === 1 ? '' : 's'}`; };

function PickTime({ view, technician, busy, onSend, onBack }: { view: View; technician: boolean; busy: boolean; onSend: (from: number, minutes: number, free?: boolean) => void; onBack?: () => void }) {
  // The other person has just seen the time on offer, so it isn't suggested again.
  const quick = view.suggestions.filter(item => item.starts_at !== (view.offer && new Date(view.offer.starts_at).toISOString()));
  const [own, setOwn] = useState(!quick.length);
  const [day, setDay] = useState(''), [start, setStart] = useState('09:00'), [minutes, setMinutes] = useState(view.minutes);
  const [problem, setProblem] = useState('');
  const [now] = useState(() => Date.now());
  const lengths = [...new Set([...JOB_LENGTHS, view.minutes])].sort((a, b) => a - b);
  function send(event: FormEvent) {
    event.preventDefault();
    const from = adelaideInstant(day, start);
    if (!from) { setProblem(day ? 'The clocks change at that time. Choose another one.' : 'Choose a day.'); return; }
    if (from <= Date.now()) { setProblem('That time has already passed. Choose a later one.'); return; }
    setProblem(''); onSend(from, minutes);
  }
  return <div className="agree-pick">
    {quick.length > 0 && <><p>{technician ? 'Your next free times. Tap one to suggest it:' : 'Tap a free time to book it, then pay:'}</p>
      <div className="agree-times">{quick.map(item => <button key={item.starts_at} type="button" disabled={busy} onClick={() => onSend(Date.parse(item.starts_at), view.minutes, true)}>{dateRange(item.starts_at, item.ends_at)}</button>)}</div></>}
    {!own ? <button type="button" className="agree-link" disabled={busy} onClick={() => setOwn(true)}>{technician ? 'Choose another day or time' : 'None of these suit me'}</button>
      : <form onSubmit={send} noValidate><fieldset disabled={busy}><legend className="sr-only">Your own day and time</legend>
        <div className="agree-fields">
          <label>Day<input type="date" required value={day} min={adelaideWall(now).slice(0, 10)} max={adelaideWall(now + LAST_DAY_MS).slice(0, 10)} onChange={event => { setDay(event.currentTarget.value); setProblem(''); }}/></label>
          <label>Start<select value={start} onChange={event => { setStart(event.currentTarget.value); setProblem(''); }}>{STARTS.filter(value => technician || value >= WORKDAY.starts).map(value => <option key={value} value={value}>{startLabel(value)}</option>)}</select></label>
          {technician && <label>How long it takes<select value={minutes} onChange={event => setMinutes(Number(event.currentTarget.value))}>{lengths.map(value => <option key={value} value={value}>{lengthLabel(value)}</option>)}</select></label>}
        </div>
        {!technician && <p className="agree-note">The job takes about {lengthLabel(minutes)}. Times are Adelaide time. Your technician has to say yes to this one before you can pay.</p>}
        {problem && <p role="alert">{problem}</p>}
        <button type="submit" className="agree-main">Suggest this time</button>
      </fieldset></form>}
    {onBack && <button type="button" className="agree-link" disabled={busy} onClick={onBack}>Back</button>}
  </div>;
}

/** While the customer waits for a yes: a way to book without waiting. */
function FreeNow({ view, busy, onSend }: { view: View; busy: boolean; onSend: (from: number, minutes: number, free?: boolean) => void }) {
  return <div className="agree-pick"><p>Don’t want to wait? These times are free. Tap one to book it, then pay:</p>
    <div className="agree-times">{view.suggestions.filter(item => item.starts_at !== (view.offer && new Date(view.offer.starts_at).toISOString())).map(item => <button key={item.starts_at} type="button" disabled={busy} onClick={() => onSend(Date.parse(item.starts_at), view.minutes, true)}>{dateRange(item.starts_at, item.ends_at)}</button>)}</div></div>;
}

export function AgreeTime({ role, id, account, name: fullName, revision, wait, price, onAgreed, children }: Props) {
  const name = shortName(fullName);
  const url = role === 'technician' ? `/api/v1/technician/jobs/${id}/time` : `/api/v1/care/journey/${id}/time`;
  const technician = role === 'technician';
  const [view, setView] = useState<View | null>(null);
  const [now, setNow] = useState(0);
  const [picking, setPicking] = useState(false), [busy, setBusy] = useState(false), [unsure, setUnsure] = useState(false);
  const [error, setError] = useState(''), [failed, setFailed] = useState<'' | 'signal' | 'refused'>('');
  // Kept until the answer is known, so trying again never suggests a second time.
  const attempt = useRef<Command | null>(null), locked = useRef(false), order = useRef(0);

  const call = useCallback(async (command?: Command, signal?: AbortSignal) => {
    const turn = ++order.current;
    const result = await api(url, command ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) } : { signal });
    if (result.account !== account) throw new JourneyApiError('Your account changed. Refresh before continuing.', 403, false);
    const next = readTimeView(result.data);
    if (signal?.aborted || turn !== order.current) return;
    setView(next); setNow(Date.now()); setFailed('');
    if (!next.open) onAgreed();
  }, [url, account, onAgreed]);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (locked.current) return;
    try { await call(undefined, signal); } catch (caught) { if (!signal?.aborted) setFailed(caught instanceof JourneyApiError && !caught.retryable ? 'refused' : 'signal'); }
  }, [call]);
  useEffect(() => { const controller = new AbortController(); queueMicrotask(() => void refresh(controller.signal)); return () => controller.abort(); }, [refresh, revision]);
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  async function send(command?: Command) {
    if (locked.current) return;
    if (command) attempt.current = command;
    if (!attempt.current) return;
    locked.current = true; setBusy(true); setError('');
    try { await call(attempt.current); attempt.current = null; setUnsure(false); setPicking(false); }
    catch (caught) {
      if (caught instanceof JourneyApiError && !caught.retryable) {
        attempt.current = null; setUnsure(false); setError(caught.message);
        // Most likely the other person was faster. Show what is on offer now.
        if (caught.status === 409) call().catch(() => { /* the next check tries again */ });
      } else setUnsure(true);
    } finally { locked.current = false; setBusy(false); }
  }
  useKeepChecking(unsure, () => send());
  // One of their free times is booked at once. Any other time waits for the technician's yes (D-056).
  const offerTime = (from: number, minutes: number, free = false) => void send({ action: free && !technician ? 'book' : 'offer', id: crypto.randomUUID(), ...slot(from, minutes) });

  const offer = view?.offer && Date.parse(view.offer.starts_at) > now ? view.offer : null, mine = offer?.by === role;
  // A new time from the technician comes with the reply note and its sound (docs/REPLIES.md).
  const answer = !technician && offer && !mine ? offer.id : '';
  useEffect(() => { if (answer) repliesChanged(); }, [answer]);
  if (view && !view.open) return null;
  // Never a dead end: without the times, the day and time can still be suggested.
  const shown = view ?? (failed === 'signal' ? UNKNOWN : null);
  // Where the customer is on the way to paying, so a missing Pay button never looks like a fault.
  const free = !technician && !!shown?.suggestions.some(item => item.starts_at !== (offer && new Date(offer.starts_at).toISOString()));
  const step = mine ? 2 : 1, steps = !price ? [] : mine ? ['You suggested a time', `${name} says yes`, `You pay ${price}. The Pay button opens here by itself`]
    : offer ? [`Say yes to ${name}’s time, or pick another`, `You pay ${price}`]
    : free ? ['Tap a free time', `You pay ${price}`] : ['Pick a day and time', `${name} says yes`, `You pay ${price}. The Pay button opens here by itself`];
  return <section id="time" className={`${technician ? 'technician-panel' : 'journey-panel'} agree-time`} data-answer={(offer && !mine) || undefined} aria-labelledby="agree-title">
    <h2 id="agree-title">{technician ? 'Agree on a day and time' : mine ? `Waiting for ${name} to say yes` : 'Pick a day and time'}</h2>
    {steps.length > 0 && <ol className="agree-steps" aria-label="Steps until you pay">{steps.map((label, index) => <li key={index} aria-current={index + 1 === step ? 'step' : undefined} data-done={index + 1 < step || undefined}><span aria-hidden="true">{index + 1 < step ? '✓' : index + 1}</span>{label}</li>)}</ol>}
    {!shown ? failed === 'refused'
        ? <div role="status"><p>We can’t show the times here. Your sign-in on this device may have changed.</p><button type="button" className="agree-main" onClick={() => window.location.reload()}>Open this page again</button></div>
        : <p role="status">Loading times…</p>
      : unsure ? <div role="status"><p>Your signal is weak. We’ll keep checking by ourselves whether that went through. It won’t be sent twice.</p><button type="button" className="agree-main" disabled={busy} onClick={() => void send()}>{busy ? 'Sending…' : 'Try now'}</button></div>
      : <>
        <div role="status">{offer ? <>
          <p>{mine ? 'You suggested' : `${name[0].toUpperCase()}${name.slice(1)} suggests`}</p><p className="agree-offer">{dateRange(offer.starts_at, offer.ends_at)}</p>
          {mine && <p>{technician ? `Waiting for ${name} to answer.` : 'You can’t pay just yet. Keep this page open, or come back any time.'}{!technician && wait && now < Date.parse(wait.due_at) && Date.parse(wait.due_at) < Date.parse(offer.starts_at) ? ` We expect an answer by ${waitTime(wait.due_at, now)}.` : ''}{!technician && wait?.chased ? ' It’s taking longer than it should, so Skycar staff have been told.' : ''}</p>}
        </> : !view ? <p>We couldn’t load {technician ? 'your' : `${name}’s`} free times just now. You don’t have to wait: suggest a day and time yourself. We’ll keep checking.</p>
          : <p>{view.offer ? 'The last suggested time has passed. ' : ''}{free ? `Tap one of ${name}’s free times and it’s yours once you’ve paid. Questions first? Ask in the messages below.` : `Suggest a time, or wait for ${name} to suggest one. Talk it through in the messages below.`}</p>}</div>
        {mine && free && !picking && shown && <FreeNow view={shown} busy={busy} onSend={offerTime}/>}
        {children}
        {error && <p role="alert">{error}</p>}
        {offer && !mine && !picking && <button type="button" className="agree-main" disabled={busy} onClick={() => void send({ action: 'accept', id: offer.id })}>{busy ? 'Sending…' : `Accept ${clock(offer.starts_at)}`}</button>}
        {offer && !picking ? <button type="button" className={mine ? 'agree-link' : 'agree-second'} disabled={busy} onClick={() => { setError(''); setPicking(true); }}>{technician || mine ? 'Suggest another time' : 'Pick another time'}</button>
          : <PickTime key={`${offer?.id}:${shown.minutes}`} view={shown} technician={technician} busy={busy} onSend={offerTime} onBack={offer ? () => setPicking(false) : undefined}/>}
        <p className="agree-note">{technician ? 'Once you both agree, the booking is confirmed and the customer pays. You then see their name and address.' : 'Skycar holds your payment until the job is finished.'}</p>
      </>}
  </section>;
}
