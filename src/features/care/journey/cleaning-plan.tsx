"use client";
// A regular cleaning plan on the booking page (D-042): when the next clean is, book it, skip it or stop. Also turns a paid single clean into a plan.
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { cleaningPackage } from '@/domain/care/cleaning.mjs';
import { rememberSent } from '@/features/care/sent-requests';
import { SignalNote } from '@/features/care/signal-note';
import { useSlow } from '@/features/care/keep-checking';
import { CleanOften } from '@/features/quoting/clean-often';
import { api, date, type Cleaning } from './types';
import '@/features/quoting/cleaning-menu.css';

/** A technician's free times are open two weeks ahead. */
const BOOK_AHEAD = 14 * 86400000;
const day = (time: number) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', weekday: 'long', day: 'numeric', month: 'long' }).format(time);

export function CleaningPlanPanel({ id, account, vehicle, cleaning, state, paid, now, onChanged }: { id: string; account: string; vehicle: string; cleaning: Cleaning; state: string; paid: boolean; now: number; onChanged: () => Promise<void> | void }) {
  const router = useRouter();
  const { plan, choice } = cleaning, regular = !!choice && !!cleaningPackage(choice.package)?.regular;
  const [weeks, setWeeks] = useState<number | null>(plan?.every_weeks ?? 4);
  const [busy, setBusy] = useState(''), [asking, setAsking] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const working = useRef(false), slow = useSlow(!!busy);
  if (!cleaning.plans || (!plan && !(regular && paid && ['scheduled', 'in_progress', 'completed'].includes(state)))) return null;

  async function act(action: 'start' | 'skip' | 'stop' | 'next', done = '') {
    if (working.current) return;
    working.current = true; setBusy(action); setError(''); setNotice('');
    try {
      const result = await api(`/api/v1/care/journey/${id}/cleaning-plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...(action === 'start' ? { every_weeks: weeks } : {}) }) });
      if (result.account !== account) throw new Error('Your account changed. Refresh before continuing.');
      if (action === 'next') {
        const next = result.data?.id;
        if (typeof next !== 'string') throw new Error('We couldn’t open your next clean. Please try again.');
        if (account.startsWith('guest:')) rememberSent(next, vehicle, new Date().toISOString());
        router.push(`/care/journey/${next}`); return;
      }
      setAsking(false); setNotice(done); await onChanged();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That didn’t go through. Please try again.');
      // It may have gone through after all: show what is saved, so nothing is skipped twice.
      if (action !== 'next') await onChanged();
    } finally { working.current = false; setBusy(''); }
  }
  const notes = <>{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}{slow && <SignalNote title="Still sending">Your connection is slow. Please keep this page open.</SignalNote>}</>;

  if (plan && !plan.latest) return plan.next_visit === id
    ? <section id="plan" className="clean-card plan-card" aria-labelledby="plan-title"><h2 id="plan-title">Your next regular clean</h2><p>Your usual time would be <strong>{date(plan.next_at)}</strong>. Book it below, or pick another time.</p></section>
    : <section id="plan" className="clean-card plan-card" aria-labelledby="plan-title"><h2 id="plan-title">Your cleaning plan</h2><p>This was an earlier clean. Your plan is on your latest one.</p><Link className="clean-button quiet" href={`/care/journey/${plan.last_visit}#plan`}>Open my plan</Link></section>;

  if (!plan?.active) return <section id="plan" className="clean-card plan-card" aria-labelledby="plan-title">
    <h2 id="plan-title">{plan ? 'Your plan is stopped' : 'Keep it this clean'}</h2><p>{plan ? 'We won’t remind you any more. Start again whenever you like.' : 'Have the same clean again, on the same day and time. You pay for each one when you book it.'}</p>
    <CleanOften weeks={weeks} onChange={setWeeks} once={false}/>{notes}
    <button type="button" className="clean-button" disabled={!!busy} onClick={() => void act('start', 'Your plan is on.')}>{busy ? 'One moment…' : `Clean my car every ${weeks} weeks`}</button>
  </section>;

  const next = Date.parse(plan.next_at), from = next - BOOK_AHEAD, open = now >= from, late = next <= now;
  return <section id="plan" className="clean-card plan-card" aria-labelledby="plan-title">
    <div className="clean-head"><div><h2 id="plan-title">Your cleaning plan</h2><p>{choice ? `${cleaningPackage(choice.package)!.name}, every` : 'Every'} {plan.every_weeks} weeks</p></div></div>
    <div className="plan-next"><span>{late ? 'It’s time for your next clean' : 'Next clean'}</span><strong>{late ? 'Pick a day that suits you' : date(plan.next_at)}</strong><small>{plan.next_visit ? 'Started, but not booked yet' : 'Not booked yet'}</small></div>
    {notes}
    {plan.next_visit || open ? <button type="button" className="clean-button" disabled={!!busy} onClick={() => void act('next')}>{busy === 'next' ? 'Opening…' : plan.next_visit ? 'Finish booking it' : 'Book my next clean'}</button>
      : <p>You can book it from {day(from)}. We’ll remind you by email a week before.</p>}
    {asking ? <div className="plan-ask"><p>Stop your plan? {state === 'scheduled' ? 'The clean you’ve already booked still goes ahead.' : 'You can start it again later.'}</p><div><button type="button" className="clean-button" disabled={!!busy} onClick={() => void act('stop')}>{busy === 'stop' ? 'Stopping…' : 'Yes, stop it'}</button><button type="button" className="clean-button quiet" disabled={!!busy} onClick={() => setAsking(false)}>Keep my plan</button></div></div>
      : <div className="plan-actions"><button type="button" disabled={!!busy} onClick={() => void act('skip', 'Skipped. Your plan moves on to the one after.')}>{busy === 'skip' ? 'Skipping…' : 'Skip this one'}</button><button type="button" disabled={!!busy} onClick={() => setAsking(true)}>Stop my plan</button></div>}
    <p className="plan-small">Nothing is charged until you book a clean.</p>
  </section>;
}
