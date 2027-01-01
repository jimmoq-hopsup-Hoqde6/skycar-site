"use client";
// On the customer's booking: ask someone else to pay, and wait for them (docs/PAYER_LINKS.md).
import { useState, type FormEvent } from 'react';
import { PAYER_NAME_MAX, payerLink, startName } from '@/domain/care/payer-link.mjs';
import { api, date, money, type Journey } from '@/features/care/journey/types';
import './payer.css';

type Payer = NonNullable<Journey['payer']>;
const message = (caught: unknown) => caught instanceof Error ? caught.message : 'That didn’t work. Please try again.';

/** Under the Pay button. `earlier` ran out without being paid. */
export function AskSomeoneToPay({ id, cents, earlier, onSaved }: { id: string; cents: number; earlier: Payer | null; onSaved: () => void }) {
  const [name, setName] = useState(earlier?.name ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try { await api(`/api/v1/care/journey/${id}/payer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }); onSaved(); }
    catch (caught) { setError(message(caught)); } finally { setBusy(false); }
  }
  return <details className="payer-ask" open={!!earlier}><summary>Is someone else paying?</summary>
    <form onSubmit={save}>
      <p>We make a private link for you to send. They pay the {money(cents)} by card, and you stay in charge of the booking.</p>
      <label className="care-field">Who is paying?<input value={name} onChange={event => setName(event.target.value)} required maxLength={PAYER_NAME_MAX} autoComplete="off" placeholder="Dad, or the other driver" disabled={busy} /></label>
      {error && <p role="alert" className="payer-error">{error}</p>}
      <button className="payer-second" type="submit" disabled={busy}>{busy ? 'One moment…' : earlier ? 'Make a new link' : 'Make their payment link'}</button>
    </form>
  </details>;
}

/** Instead of the Pay button while the other person hasn't paid. */
export function WaitingForPayer({ id, payer, cents, service, onChanged }: { id: string; payer: Payer; cents: number; service: string; onChanged: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const link = () => payerLink(window.location.origin, payer.token ?? '');
  async function copy() {
    try { await navigator.clipboard.writeText(link()); setNote('Link copied. Paste it into a message to them.'); }
    catch { setNote(link()); }
  }
  async function send() {
    if (!navigator.share) return copy();
    try { await navigator.share({ title: 'Skycar payment', text: `Here’s the payment for my ${service === 'cleaning' ? 'car clean' : 'repair'} with Skycar: ${money(cents)}. Skycar holds the money until the job is done.`, url: link() }); }
    catch (caught) { if (!(caught instanceof DOMException && caught.name === 'AbortError')) await copy(); }
  }
  async function payMyself() {
    if (busy) return;
    setBusy(true); setError('');
    try { await api(`/api/v1/care/journey/${id}/payer`, { method: 'DELETE' }); onChanged(); }
    catch (caught) { setError(message(caught)); setBusy(false); }
  }
  return <section className="journey-panel journey-payment" aria-label="Payment">
    <p className="eyebrow">WAITING FOR PAYMENT</p><h2>{startName(payer.name)} can pay {money(cents)}</h2>
    <p role="status">{payer.opened ? `${startName(payer.name)} has opened your link. ` : ''}We’ll tell you here as soon as it’s paid. Your booking is secured then.</p>
    <button className="care-entry-button" type="button" onClick={() => void send()}>{payer.opened ? 'Send the link again' : 'Send the link'}</button>
    <button className="payer-second" type="button" onClick={() => void copy()}>Copy the link</button>
    {note && <p role="status" className="payer-note">{note}</p>}
    <p className="payer-small">The link works until <strong>{date(payer.expires_at)}</strong>. Anyone with it can pay. They see your first name, the car, the work, the technician, the time and the price. They don’t see your phone, address or photos.</p>
    {error && <p role="alert" className="payer-error">{error}</p>}
    <button className="journey-text-button" type="button" disabled={busy} onClick={() => void payMyself()}>{busy ? 'One moment…' : 'I’ll pay it myself instead'}</button>
  </section>;
}
