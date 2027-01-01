"use client";
// The 24-hour service on the booking page (D-047, docs/RUSH_SERVICE.md): until when, what it costs, and taking it off.
import { useState } from 'react';
import type { Needed } from '@/domain/care/needed.mjs';
import { wholeDollars } from '@/features/referrals/dollars';
import { api, date } from './types';

type Props = { id: string; rush: NonNullable<Needed['rush']>; state: string; paid: boolean; onChanged: () => void };

/** What happened to the extra, in one or two sentences. Null when there is nothing left to say. */
export function rushText({ rush, state, paid }: Pick<Props, 'rush' | 'state' | 'paid'>) {
  const extra = wholeDollars(rush.extra_cents);
  if (rush.active) return ['in_progress', 'completed'].includes(state) ? null
    : { title: '24-hour service', text: `The work starts by ${date(rush.deadline)}, or you don’t pay the ${extra} extra.${paid ? '' : ' It’s included in the price.'}` };
  if (rush.refund) return { title: `Your ${extra} is ${rush.refund === 'done' ? 'on its way back' : 'coming back to you'}`, text: `The work didn’t start within 24 hours, so you don’t pay the extra. ${rush.refund === 'done' ? 'It was sent to your card. Banks can take 5 to 10 business days to show it.' : rush.refund === 'due' ? 'We’re sending it to your card.' : 'Skycar is arranging it for you.'}` };
  return rush.reason === 'too_late' || rush.reason === 'later_time' ? { title: `The ${extra} extra is off`, text: `${rush.reason === 'too_late' ? 'The 24 hours are over' : 'Your time is after the 24 hours'}, so the 24-hour service no longer costs you anything. Your job goes on as normal.` } : null;
}

export function RushNote({ id, rush, state, paid, onChanged }: Props) {
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const said = rushText({ rush, state, paid });
  if (!said) return null;
  async function stop() {
    setBusy(true); setError('');
    try { await api(`/api/v1/care/journey/${id}/rush`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); onChanged(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Please try again.'); }
    finally { setBusy(false); }
  }
  // Once a time is agreed the technician has planned for it.
  const canStop = rush.active && ['review', 'quotes_ready', 'booking_requested'].includes(state);
  return <section className="journey-panel" aria-labelledby="rush-title"><h2 id="rush-title">{said.title}</h2><p role="status">{said.text}</p>
    {canStop && (asking ? <><p>Take it off? The {wholeDollars(rush.extra_cents)} comes off every price, and technicians no longer see your job as urgent. You can’t add it again.</p>
      <button type="button" className="care-entry-button" disabled={busy} onClick={() => void stop()}>{busy ? 'Taking it off…' : 'Yes, take it off'}</button><button type="button" className="journey-text-button" disabled={busy} onClick={() => setAsking(false)}>Keep it</button></>
      : <button type="button" className="journey-text-button" onClick={() => setAsking(true)}>No longer urgent? Take it off</button>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}
