"use client";
// Cleaning price lists on the booking page (D-027): choose a package, then a free time, and it's booked.
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CAR_SIZES, CLEANING_PACKAGES, PAY_WITHIN_MINUTES, carSize, cleaningPackage, durationText, planText, timesByDay, usualTime } from '@/domain/care/cleaning.mjs';
import { api, clock, money, JourneyApiError, type Cleaning, type Quote } from './types';
import { useKeepChecking, useSlow } from '@/features/care/keep-checking';
import { SignalNote } from '@/features/care/signal-note';
import { CleanOften } from '@/features/quoting/clean-often';
import { CleaningIncludes } from '@/features/quoting/cleaning-includes';
import '@/features/quoting/cleaning-menu.css';
import './cleaning.css';

export function ChooseCleaning({ id, account, cleaning, onChanged }: { id: string; account: string; cleaning: Cleaning; onChanged: () => Promise<void> | void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { choice } = cleaning;
  const [weeks, setWeeks] = useState(choice?.every_weeks ?? null);
  const [picked, setPicked] = useState(choice?.package ?? '');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      const result = await api(`/api/v1/care/journey/${id}/cleaning`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'choose', package: form.get('package'), size: form.get('size'), ...(cleaning.plans && weeks && cleaningPackage(String(form.get('package')))?.regular ? { every_weeks: weeks } : {}) }) });
      if (result.account !== account) throw new Error('Your account changed. Refresh before continuing.');
      await onChanged();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Your choice could not be saved.'); }
    finally { setBusy(false); }
  }
  const form = <form onSubmit={save} className="cleaning-choose" key={`${choice?.package}:${choice?.size}`}><fieldset disabled={busy}>
    <label className="care-field">Service<select name="package" required value={picked} onChange={event => setPicked(event.target.value)}><option value="" disabled>Choose a service</option>{CLEANING_PACKAGES.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    <label className="care-field">Car size<select name="size" required defaultValue={choice?.size ?? ''}><option value="" disabled>Choose a size</option>{CAR_SIZES.map(size => <option key={size.id} value={size.id}>{size.name}: {size.detail}</option>)}</select></label>
    {cleaning.plans && !cleaning.plan && cleaningPackage(picked)?.regular && <CleanOften weeks={weeks} onChange={setWeeks}/>}
    {error && <p role="alert">{error}</p>}
    <button className="care-entry-button" type="submit">{busy ? 'Finding prices…' : choice ? 'Update prices' : 'See prices'}</button>
  </fieldset></form>;
  return <section className="journey-panel" aria-labelledby="cleaning-choice"><p className="eyebrow">YOUR CLEAN</p>
    {choice ? <><h2 id="cleaning-choice">{cleaningPackage(choice.package)!.name}</h2><p>{carSize(choice.size)!.name} car{choice.every_weeks && !cleaning.plan ? `, ${planText(choice.every_weeks)}. You book and pay for one clean at a time.` : ''}</p><CleaningIncludes item={cleaningPackage(choice.package)!} folded/><details><summary>Change service or car size</summary>{form}</details></>
      : <><h2 id="cleaning-choice">See prices now</h2><p>Choose a service and your car’s size to see what technicians near you charge.</p>{form}</>}
  </section>;
}

/** Pick one of the technician's free times and book it. `usual`: the time of a regular clean, picked already when it is free. */
export function BookCleaning({ id, account, quote, area, usual, usualAddress = '', ready, children, onBooked, onBack }: { id: string; account: string; quote: Quote; area: string; usual?: string; usualAddress?: string; ready: boolean; children: ReactNode; onBooked: () => Promise<void> | void; onBack: () => void }) {
  const [times, setTimes] = useState<string[] | null>(null);
  const [day, setDay] = useState(0);
  const [picked, setPicked] = useState('');
  const [address, setAddress] = useState(usualAddress);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A lost answer is asked again with the same key and details, so it can never book twice.
  const [attempt, setAttempt] = useState<{ key: string; body: string } | null>(null);
  const sendingNow = useRef(false);
  const [lost, setLost] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await api(`/api/v1/care/journey/${id}/cleaning?quote=${quote.id}`, { signal });
      if (result.account !== account || !Array.isArray(result.data?.times)) throw new Error('We couldn’t load the free times.');
      setTimes(result.data.times);
      const same = usual ? usualTime(result.data.times, usual) : null;
      if (same) { setDay(timesByDay(result.data.times).findIndex(item => item.times.includes(same))); setPicked(same); }
    } catch (caught) { if (!signal?.aborted) setError(caught instanceof Error ? caught.message : 'We couldn’t load the free times.'); }
  }, [id, account, quote.id, usual]);
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => void load(controller.signal));
    title.current?.focus({ preventScroll: true }); title.current?.scrollIntoView({ block: 'start' });
    return () => controller.abort();
  }, [load]);
  const days = timesByDay(times ?? []), shown = days[Math.min(day, days.length - 1)];
  async function book(event?: FormEvent) {
    event?.preventDefault();
    if (sendingNow.current || (!attempt && (!picked || !ready))) return;
    sendingNow.current = true;
    const sending = attempt ?? { key: crypto.randomUUID(), body: JSON.stringify({ action: 'book', quote_id: quote.id, starts_at: picked, address: address.trim() }) };
    setAttempt(sending); setBusy(true); setError('');
    try {
      await api(`/api/v1/care/journey/${id}/cleaning`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': sending.key }, body: sending.body });
      setAttempt(null); setLost(false); await onBooked();
    } catch (caught) {
      if (caught instanceof JourneyApiError && caught.retryable) { setLost(true); return; }
      setLost(false); setError(caught instanceof Error ? caught.message : 'We couldn’t confirm your booking.');
      if (caught instanceof JourneyApiError) { setAttempt(null); setPicked(''); void load(); }
    } finally { sendingNow.current = false; setBusy(false); }
  }
  useKeepChecking(lost, () => book());
  const slow = useSlow(busy);
  const minutes = Math.round((Date.parse(quote.ends_at!) - Date.parse(quote.starts_at!)) / 60000);
  return <form className="journey-panel journey-choice cleaning-book" onSubmit={book}>
    <h3 ref={title} tabIndex={-1}>{quote.expert_name} · {money(quote.total_price_cents)} total</h3>
    <p className="journey-booking-meta">All fees and GST included. Takes about {durationText(minutes)}. Adelaide time.</p>
    {usual && !!days.length && !times?.some(time => Date.parse(time) === Date.parse(usual)) && <p role="status">Your usual time isn’t free, so please check the day and time below.</p>}
    {!times && !error && <p role="status">Loading free times…</p>}
    {times && !days.length && <p role="status">No free times in the next two weeks. Go back and choose another technician.</p>}
    {shown && <fieldset disabled={busy || !!attempt}><legend className="sr-only">Choose a time</legend>
      <div className="cleaning-days" role="group" aria-label="Day">{days.map((item, index) => <button key={item.name} type="button" aria-pressed={item === shown} onClick={() => { setDay(index); setPicked(''); }}>{item.name}</button>)}</div>
      <div className="cleaning-times" role="group" aria-label={`Start time on ${shown.name}`}>{shown.times.map(time => <button key={time} type="button" aria-pressed={picked === time} onClick={() => setPicked(time)}>{clock(time)}</button>)}</div>
      <label className="care-field">Service street address<input name="address" minLength={5} maxLength={250} required autoComplete="street-address" placeholder="Where the car will be" value={address} onChange={event => setAddress(event.target.value)}/></label>
      <p className="care-help">{area}</p>
    </fieldset>}
    {children}
    {!ready && <p className="care-entry-warning" role="status">Add your name and phone under “Service details” below first, so your technician can reach you.</p>}
    {error && <p role="alert">{error}</p>}
    {(lost || slow) && <SignalNote title="Still booking your time">Your signal is weak. Keep this page open and we’ll keep trying by ourselves. You can’t be booked twice.</SignalNote>}
    {!!days.length && <button className="care-entry-button" type="submit" disabled={busy || (!attempt && (!picked || !ready))}>{busy ? 'Booking…' : attempt ? 'Check my booking' : picked ? `Book ${shown?.name}, ${clock(picked)}` : 'Choose a time'}</button>}
    <p className="care-help">You’re booked straight away. Then pay within {PAY_WITHIN_MINUTES} minutes to keep the time. Skycar holds your payment until the job is done.</p>
    <button className="journey-text-button" type="button" disabled={busy || !!attempt} onClick={onBack}>Back to prices</button>
  </form>;
}
