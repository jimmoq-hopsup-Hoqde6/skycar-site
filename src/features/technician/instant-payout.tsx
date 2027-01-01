"use client";
// Instant payout (D-054): the free payout needs no tap. This is the choice not to wait for it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { readInstantPayouts } from '@/domain/technician/instant-payout.mjs';
import { api, date, money } from '@/features/care/journey/types';
import './membership.css';

type View = Extract<ReturnType<typeof readInstantPayouts>, { on: true }>;
const PATH = '/api/v1/technician/payouts/instant';
const post = (body: unknown) => api(PATH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const outcomes: Record<string, string> = {
  sent: 'Done. Your money is on its way and usually arrives within 30 minutes.',
  sending: 'We’re checking this payout with Stripe. Refresh in a few minutes, and don’t worry: it can’t be sent twice.',
  not_sent: 'This payout didn’t go through, and there’s no fee. Your money goes to your bank as normal, for free.',
  changed: 'The amount or the fee has just changed. Please check it again.',
};

export function InstantPayout() {
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  // Kept until Stripe answers, so tapping again after a lost connection can't pay twice.
  const attempt = useRef<{ id: string; gross_cents: number; fee_cents: number } | null>(null);
  const show = useCallback((data: unknown) => { const next = readInstantPayouts(data); setView(next.on ? next : null); }, []);
  const load = useCallback(async () => {
    try { show((await api(PATH)).data); setError(''); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Instant payouts could not be loaded.'); }
  }, [show]);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);

  async function take(offer: NonNullable<View['offer']>) {
    setBusy(true); setError(''); setMessage('');
    attempt.current ??= { id: crypto.randomUUID(), gross_cents: offer.gross_cents, fee_cents: offer.fee_cents };
    try {
      const { data } = await post(attempt.current);
      attempt.current = null;
      setMessage(outcomes[data.outcome] ?? '');
      show(data);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Please try again.'); }
    setBusy(false);
  }
  async function openStripe() {
    setBusy(true); setError('');
    try { window.location.assign((await post({ open: 'stripe' })).data.url); }
    catch (caught) { setBusy(false); setError(caught instanceof Error ? caught.message : 'Please try again.'); }
  }

  if (!view && !error) return null;
  const offer = view?.offer;
  const net = offer ? money(offer.gross_cents - offer.fee_cents) : '';
  return <section className="technician-panel" aria-labelledby="instant-title">
    <h2 id="instant-title">Need it now?</h2>
    {error && <p className="technician-error" role="alert">{error}</p>}
    {message && <p role="status"><strong>{message}</strong></p>}
    {view && <>
      <p>Your money goes to your bank by itself in a couple of business days, free. Or take it now: it usually arrives within 30 minutes, also on weekends.</p>
      {offer && <>
        <p>{offer.kind === 'paid' ? <>Ready now: {money(offer.gross_cents)}. The {view.fee_percent}% instant fee is {money(offer.fee_cents)}, so you get <strong>{net}</strong>.</>
          : <>Ready now: <strong>{net}</strong>. {offer.kind === 'free' ? 'Your free instant payout this week, for being a top technician.' : 'No fee this time, because your bank sent the last one back.'}</>}</p>
        <div className="membership-actions"><button type="button" className="membership-primary" disabled={busy} onClick={() => void take(offer)}>{busy ? 'Sending…' : `Get ${net} now`}</button></div>
        <p className="technician-note">It goes to your {offer.to.type === 'card' ? 'debit card' : 'bank account'} ending in {offer.to.last4}.{offer.fee_cents > 0 && ` By tapping, you agree that Skycar takes the ${money(offer.fee_cents)} fee from your payout balance.`}</p>
      </>}
      {view.state === 'empty' && <p className="technician-note">Nothing to pay out right now. Money shows here once a customer signs off the job.</p>}
      {view.state === 'sending' && !message && <p className="technician-note">{outcomes.sending}</p>}
      {view.state === 'not_available' && <p className="technician-note">Stripe doesn’t offer your account instant payouts yet. New accounts may need to wait.</p>}
      {view.state === 'no_destination' && <>
        <p>Stripe can’t send instant payouts to the bank account you gave them. Add a debit card on your Stripe page to use this.</p>
        <div className="membership-actions"><button type="button" disabled={busy} onClick={() => void openStripe()}>{busy ? 'Opening Stripe…' : 'Add a debit card'}</button></div>
      </>}
      {view.top && offer?.kind === 'paid' && <p className="technician-note">You’ve used this week’s free instant payout. The next one is ready on Monday.</p>}
      {!!view.recent.length && <details><summary>Your last instant payouts</summary><ul>{view.recent.map(item =>
        <li key={item.id}>{date(item.at)}: {money(item.amount_cents)}{item.fee_cents > 0 && `, fee ${money(item.fee_cents)}`}{item.status === 'failed' ? ' (sent back by your bank)' : item.status === 'sending' && ' (being checked)'}</li>)}</ul></details>}
    </>}
  </section>;
}
