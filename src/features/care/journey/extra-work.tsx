"use client";
// Extra work found on site (D-018). The technician sends it with a price, and the customer approves it by paying, or says
// no. Shown on the customer's booking, the technician's job and the operations page.
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { readExtraWorkView, type ExtraWorkItem } from '@/domain/care/extra-work.mjs';
import { careJobPrice } from '@/domain/care/pricing.mjs';
import { quotePriceCents } from '@/domain/technician/commands.mjs';
import { mountCheckout, requirePaymentsOn, type EmbeddedCheckout } from '@/features/payments/stripe-js';
import { api, date, JourneyApiError, money } from './types';

type View = ReturnType<typeof readExtraWorkView>;
type Role = 'customer' | 'technician' | 'staff';
/** `live`: the job is on, so answers can arrive at any moment and new extra work can be sent. `confirmed`: the customer has
 * confirmed the job, so the technician should be paid. `canCancel`: both sides can agree to cancel (D-028). */
type Props = { role: Role; id: string; account: string; revision: number; live: boolean; confirmed?: boolean; canCancel?: boolean; onChanged: () => void; onView?: (view: { enabled: boolean; items: number }) => void };
const REFRESH_MS = 10000;

export function ExtraWork({ role, id, account, revision, live, confirmed = false, canCancel = false, onChanged, onView }: Props) {
  const url = role === 'technician' ? `/api/v1/technician/jobs/${id}/extra-work` : `/api/v1/care/journey/${id}/extra-work`;
  const [view, setView] = useState<View | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState('');
  const locked = useRef(false);
  // The id of the extra work being written. A repeated send keeps it, so the customer is only asked once.
  const draft = useRef('');
  const target = useRef<HTMLDivElement>(null);
  const checkout = useRef<EmbeddedCheckout | null>(null);
  const tell = useRef(onView);
  useEffect(() => { tell.current = onView; });
  const closeCheckout = useCallback(() => { checkout.current?.destroy(); checkout.current = null; setPaying(''); }, []);

  const read = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await api(url, { signal });
      if (signal?.aborted) return;
      if (result.account !== account) throw new Error();
      const next = readExtraWorkView(result.data);
      setView(next); setFailed(false); tell.current?.({ enabled: next.enabled, items: next.items.filter(item => item.status !== 'withdrawn').length });
      // The customer's payment page closes if the technician took the request back.
      if (checkout.current && !next.items.some(item => item.status === 'sent')) closeCheckout();
      if (next.items.some(item => item.id === draft.current)) { draft.current = ''; setAdding(false); setError(''); }
    } catch { if (!signal?.aborted) setFailed(true); }
  }, [url, account, closeCheckout]);

  useEffect(() => { const controller = new AbortController(); queueMicrotask(() => void read(controller.signal)); return () => controller.abort(); }, [read, revision]);
  const polling = live && view?.enabled === true;
  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible' && !locked.current) void read(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [polling, read]);
  useEffect(() => () => { checkout.current?.destroy(); checkout.current = null; }, []);

  // Back from Stripe: check the payment with the server straight away.
  useEffect(() => {
    if (role !== 'customer') return;
    const page = new URL(window.location.href), session = page.searchParams.get('extra_session');
    if (!session) return;
    page.searchParams.delete('extra_session'); window.history.replaceState(null, '', page.pathname + page.search + page.hash);
    api(`/api/v1/care/journey/${id}/checkout?session=${encodeURIComponent(session)}`).then(({ data }) => {
      if (data?.status === 'not_paid') setError('Your payment was not completed. You can try again below.');
      if (data?.status === 'needs_review') setError('We received a payment we need to check. Skycar will contact you; please don’t pay again.');
    }).catch(() => setError('We could not confirm your payment yet. Refresh in a moment, and please don’t pay again.')).finally(() => void read());
  }, [role, id, read]);

  async function send(command: { action: string; id: string } & Record<string, unknown>) {
    if (locked.current) return;
    locked.current = true; setBusy(true); setError('');
    try {
      if (command.action === 'pay') requirePaymentsOn();
      const result = await api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command) });
      if (result.account !== account) throw new JourneyApiError('Your account changed. Refresh before continuing.', 403, false);
      if (command.action === 'pay' && result.data?.client_secret) {
        checkout.current?.destroy();
        checkout.current = await mountCheckout(result.data.client_secret, target.current); setPaying(command.id);
      } else closeCheckout();
      if (role === 'staff') onChanged();
    } catch (caught) {
      closeCheckout();
      setError(caught instanceof Error ? caught.message : 'We could not confirm this. Please try again.');
    } finally { locked.current = false; setBusy(false); await read(); }
  }

  const technician = role === 'technician', main = technician ? undefined : 'care-entry-button', quiet = technician ? undefined : 'journey-text-button', field = technician ? undefined : 'care-field';
  const box = (title: string, children: ReactNode) => <section className={`${technician ? 'technician-panel' : 'journey-panel'} journey-problem journey-extra`} aria-label="Extra work">
    {!technician && <p className="eyebrow">EXTRA WORK</p>}<h2>{title}</h2>
    {children}
    {error && <p role="alert">{error}</p>}
    {failed && view && <p role="status">We couldn’t check for changes. Refresh to try again.</p>}
  </section>;

  if (!view) return failed ? box('Extra work', <p role="status">We couldn’t check for extra work. Refresh to try again.</p>) : null;
  const late = (item: ExtraWorkItem) => item.status !== 'approved' && item.payment_status !== 'none';
  const waiting = view.items.find(item => item.status === 'sent');

  if (role === 'customer') {
    const shown = view.items.filter(item => item.status === 'approved' || item.status === 'declined' || late(item));
    if (!shown.length && !(waiting && live) && !error) return null;
    return box(waiting && live ? 'Your technician found extra work' : 'Extra work on your job', <>
      {waiting && live && <article><p>This isn’t in your quote, so it’s up to you.</p><blockquote>{waiting.description}</blockquote>
        <strong className="journey-price">{money(waiting.total_price_cents)} extra</strong><p>GST and all fees included. The work starts only if you approve and pay for it. Say no, and your original job stays at the same price.</p>
        {paying !== waiting.id && <button type="button" className={main} disabled={busy || !view.enabled} onClick={() => void send({ action: 'pay', id: waiting.id })}>{busy ? 'One moment…' : `Approve and pay ${money(waiting.total_price_cents)}`}</button>}
        <button type="button" className={quiet} disabled={busy} onClick={() => void send({ action: 'decline', id: waiting.id })}>No, just do the original job</button></article>}
      <div ref={target} className="journey-payment-checkout" />
      {shown.map(item => <article key={item.id}><blockquote>{item.description}</blockquote><p>{
        item.payment_status === 'refunded' ? `Skycar refunded ${money(item.total_price_cents)}. Banks usually show it within 5–10 business days.`
          : item.payment_status === 'refunding' ? `Skycar is refunding ${money(item.total_price_cents)}. We’ll show it here once it’s confirmed.`
            : late(item) ? `We received ${money(item.total_price_cents)} after this request had ended. Skycar will contact you about a refund. Please don’t pay again.`
              : item.status === 'approved' ? `You approved this and paid ${money(item.total_price_cents)}. Skycar holds it with the rest of your payment until the job is finished.`
                : `You said no. ${live ? 'Only the work in your quote goes ahead, at the same price.' : 'Your original job stayed at the same price.'}`}</p></article>)}
    </>);
  }

  if (technician) {
    if (!view.items.length && !(live && view.enabled)) return null;
    return box('Additional work', <>
      {view.items.filter(item => item.status !== 'withdrawn').map(item => <article key={item.id}><blockquote>{item.description}</blockquote>
        <p>Your price {money(item.technician_price_cents!)} before GST. The customer’s price is {money(item.total_price_cents)}.</p>
        <p><strong>{item.status === 'sent' ? 'Waiting for the customer. Don’t start this work yet.'
          : item.payment_status === 'refunded' || item.payment_status === 'refunding' ? 'Refunded to the customer. Don’t do this work.'
            : item.status === 'approved' ? 'Approved and paid. You can do this work.'
              : item.status === 'declined' ? 'The customer said no. Do the original job at the original price.' : 'This ended without an answer. Don’t do this work.'}</strong></p>
        {item.status === 'declined' && live && <p>If the original job can’t be done properly without it, {canCancel ? 'stop and ask the customer to cancel below. They get a full refund.' : 'stop and contact Skycar before you go on.'}</p>}
        {item.status === 'sent' && <><p>Ask the customer to open their booking on their phone. This updates by itself. Finishing the job ends the request.</p>
          <button type="button" disabled={busy} onClick={() => void send({ action: 'withdraw', id: item.id })}>Take this back</button></>}
      </article>)}
      {live && view.enabled && !waiting && (adding
        ? <TechnicianForm busy={busy} onCancel={() => { draft.current = ''; setAdding(false); }} onSend={(description, price) => { draft.current ||= crypto.randomUUID(); void send({ action: 'send', id: draft.current, description, price_cents: price }); }} />
        : <><p>Found something that isn’t in the quote? Send it to the customer with a price. They approve and pay on their phone before you start it. The booked price never changes.</p>
          <button type="button" disabled={busy} onClick={() => { setError(''); setAdding(true); }}>Additional work</button></>)}
    </>);
  }

  if (!view.items.length) return null;
  return box('Extra work on this job', view.items.map(item => <article key={item.id}><blockquote>{item.description}</blockquote>
    <p>{money(item.total_price_cents)} for the customer, {money(item.technician_price_cents!)} before GST for the technician. Sent {date(item.created_at)}.</p>
    <p><strong>{{ sent: 'Waiting for the customer', approved: 'Approved', declined: 'The customer said no', withdrawn: 'Taken back by the technician', closed: 'Ended without an answer' }[item.status]} · {{ none: 'not paid', held: 'payment held', refunding: 'refund in progress', refunded: 'refunded' }[item.payment_status]}{item.payout_status === 'transferred' ? ' · technician paid' : ''}</strong></p>
    {late(item) && item.payment_status === 'held' && <p role="alert">The customer paid after this request had ended, so the work wasn’t approved. Refund it.</p>}
    {item.payment_status === 'refunding' && <button type="button" className={main} disabled={busy} onClick={() => void send({ action: 'check_refund', id: item.id })}>Check this refund</button>}
    {item.payment_status === 'held' && item.payout_status !== 'transferred' && <>
      {confirmed && item.status === 'approved' && <><p>The technician’s payout for this work hasn’t gone through yet. Retrying never pays twice.</p>
        <button type="button" className={main} disabled={busy} onClick={() => void send({ action: 'release_payout', id: item.id })}>Retry this payout</button></>}
      {item.payout_status !== 'sending' && <details><summary>Refund only this extra work</summary><form onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void send({ action: 'refund', id: item.id, reason: String(new FormData(event.currentTarget).get('reason')).trim() }); }}>
        <fieldset disabled={busy}><label className={field}>Reason (saved with the refund)<textarea name="reason" required minLength={10} maxLength={500} /></label>
          <label className="care-check"><input type="checkbox" required /> Refund {money(item.total_price_cents)}. This can’t be undone.</label>
          <button type="submit" className={main}>Refund extra work</button></fieldset></form></details>}</>}
    {item.payment_status === 'held' && item.payout_status === 'transferred' && <p>The technician has been paid for this. Reverse their transfer in Stripe before refunding.</p>}
  </article>));
}

function TechnicianForm({ busy, onSend, onCancel }: { busy: boolean; onSend: (description: string, priceCents: number) => void; onCancel: () => void }) {
  const [price, setPrice] = useState('');
  let cents = 0;
  try { cents = quotePriceCents(price); } catch { /* the price is still being typed */ }
  return <form onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (cents) onSend(String(new FormData(event.currentTarget).get('description')).trim(), cents); }}><fieldset disabled={busy}>
    <label>What needs doing, and why<textarea name="description" required minLength={10} maxLength={1000} placeholder="For example: the dent goes into the rear door, so the door needs paint too." /></label>
    <label>Your price for this work, before GST (AUD)<input required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" value={price} onChange={event => setPrice(event.currentTarget.value)} /></label>
    {cents > 0 && <p role="status">The customer sees <strong>{money(careJobPrice(cents).total_cents)}</strong>, with Skycar’s 15% fee and GST included.</p>}
    <button type="submit">Send to customer</button> <button type="button" onClick={onCancel}>Cancel</button>
  </fieldset></form>;
}
