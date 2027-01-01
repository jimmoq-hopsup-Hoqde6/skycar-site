"use client";
// The page behind a payment link (docs/PAYER_LINKS.md): what it is for, what it costs, how the money is protected, pay.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SkycarHome } from '@/components/skycar-logo';
import { isPayerToken, readPayerView } from '@/domain/care/payer-link.mjs';
import { api, dateRange, date, JourneyApiError, money, shortName } from '@/features/care/journey/types';
import { useKeepChecking, useSlow } from '@/features/care/keep-checking';
import { SignalNote } from '@/features/care/signal-note';
import { mountCheckout, requirePaymentsOn, type EmbeddedCheckout } from '@/features/payments/stripe-js';
import '@/features/care/request-form.css';
import './payer.css';

type View = ReturnType<typeof readPayerView>;
const post = (path: string, token: string) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
const NEEDS_REVIEW = 'We received a payment we need to check. Please don’t pay again. Skycar will sort it out and refund anything paid twice.';

export function PayerPage({ invoices }: { invoices: boolean }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState('');
  // What a weak signal is holding up. It is tried again by itself.
  const [lost, setLost] = useState<'opening' | 'paying' | null>(null);
  const [phase, setPhase] = useState<'opening' | 'checking' | 'idle' | 'starting' | 'form'>('opening');
  const [stopped, setStopped] = useState(false);
  const token = useRef(''), busy = useRef(false), checkout = useRef<EmbeddedCheckout | null>(null), form = useRef<HTMLDivElement>(null);

  // The payment number stays in the address until there is an answer, so a reload checks the same payment again.
  const open = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const url = new URL(window.location.href), session = url.searchParams.get('checkout_session');
      if (session) {
        setPhase('checking');
        const { data } = await api(`/api/v1/pay/checkout?session=${encodeURIComponent(session)}`);
        if (isPayerToken(data?.token)) { token.current = data.token; window.history.replaceState(null, '', `/pay#${data.token}`); }
        if (data?.status === 'needs_review') { setError(NEEDS_REVIEW); setStopped(true); setLost(null); setPhase('idle'); return; }
        if (data?.status === 'not_paid') setError('Your payment wasn’t completed and nothing was charged. You can try again below.');
      } else token.current = url.hash.slice(1);
      setView(readPayerView((await post('/api/v1/pay', token.current)).data));
      setLost(null); setPhase('idle');
    } catch (caught) {
      if (caught instanceof JourneyApiError && caught.retryable) { setLost('opening'); return; }
      setLost(null); setPhase('idle'); setStopped(true); setError(caught instanceof Error ? caught.message : 'We couldn’t open this link. Please try again.');
    } finally { busy.current = false; }
  }, []);
  useEffect(() => {
    queueMicrotask(() => void open());
    // Opening another payment link in the same tab only changes the part after #.
    const changed = () => { if (window.location.hash.slice(1) !== token.current) window.location.reload(); };
    window.addEventListener('hashchange', changed);
    return () => { window.removeEventListener('hashchange', changed); checkout.current?.destroy(); checkout.current = null; };
  }, [open]);

  async function pay() {
    if (busy.current) return;
    busy.current = true; setError(''); setPhase('starting');
    let again = false;
    try {
      requirePaymentsOn();
      const { data } = await post('/api/v1/pay/checkout', token.current);
      setLost(null);
      if (data?.status === 'needs_review') { setError(NEEDS_REVIEW); setStopped(true); setPhase('idle'); return; }
      if (data?.status === 'held') { again = true; return; }
      if (typeof data?.client_secret !== 'string') throw new Error('We couldn’t open the payment form. Please try again.');
      checkout.current?.destroy(); checkout.current = null;
      checkout.current = await mountCheckout(data.client_secret, form.current); setPhase('form');
    } catch (caught) {
      // Nothing is charged until the card form is filled in, so opening it again is safe.
      if (caught instanceof JourneyApiError && caught.status === 0) { setLost('paying'); return; }
      setLost(null); setPhase('idle'); setError(caught instanceof Error ? caught.message : 'We couldn’t open the payment form. Please try again.');
      // The booking changed in the meantime: show what the link says now.
      again = caught instanceof JourneyApiError && caught.status === 409;
    } finally { busy.current = false; if (again) void open(); }
  }
  useKeepChecking(lost !== null, () => lost === 'paying' ? pay() : open());
  const slow = useSlow(phase === 'opening' || phase === 'checking' || phase === 'starting');
  const work = view?.service === 'cleaning' ? 'car clean' : 'repair';

  return <main className="payer-shell" id="main-content">
    <nav aria-label="Main navigation"><SkycarHome /></nav>
    {(phase === 'opening' || phase === 'checking') && <><h1>{phase === 'checking' ? 'Checking your payment' : 'Opening the payment'}</h1>
      <p role="status">{lost || slow ? `Your signal is weak, so this is taking longer. Keep this page open and it will update by itself.${phase === 'checking' ? ' Please don’t pay again.' : ''}` : 'This only takes a moment.'}</p></>}
    {stopped && !view && <><h1>We couldn’t show this payment</h1><p role="alert" className="payer-error">{error}</p></>}
    {stopped && view && <p role="alert" className="payer-error">{error}</p>}
    {!stopped && view?.status === 'ready' && phase !== 'opening' && phase !== 'checking' && <>
      <h1>{view.customer} asked you to pay for a {work}</h1>
      <section className="payer-card" aria-label="What you’re paying for">
        <strong className="payer-price">{money(view.amount_cents)}</strong><span>Total, GST included</span>
        <dl><div><dt>Car or item</dt><dd>{view.vehicle}</dd></div><div><dt>Work</dt><dd>{view.work}</dd></div>
          <div><dt>Technician</dt><dd>{shortName(view.technician)}</dd></div><div><dt>When</dt><dd>{dateRange(view.starts_at, view.ends_at)}</dd></div></dl>
      </section>
      {error && <p role="alert" className="payer-error">{error}</p>}
      {phase === 'starting' && (lost || slow) && <SignalNote title="Still opening the secure payment">Your signal is weak. Nothing has been charged. Keep this page open and we’ll keep trying by ourselves.</SignalNote>}
      {phase !== 'form' && <><button type="button" className="care-entry-button payer-pay" disabled={phase === 'starting'} onClick={() => void pay()}>{phase === 'starting' ? 'Opening secure checkout…' : `Pay ${money(view.amount_cents)} securely`}</button>
        <p className="payer-small">Please pay by {date(view.expires_at)}. Stripe processes the payment. Skycar never sees your card number.</p></>}
      <div ref={form} className="payer-form" />
      <section className="payer-safe"><h2>How your money is protected</h2><ul>
        <li><strong>Skycar holds it.</strong> The technician is paid only after the job is finished.</li>
        <li><strong>{view.customer} checks the work</strong> and signs it off. You don’t need to do anything else.</li>
        <li><strong>You pay this amount and no more.</strong> If extra work comes up, we ask {view.customer}, not you.</li>
        <li><strong>Refunds come back to you.</strong> If the booking is cancelled and refunded, the money goes back to the card you paid with.</li>
      </ul>
        {invoices && <p>The invoice goes to {view.customer} when the job is finished. Ask them if you need a copy.</p>}
        <p>Only pay if you know {view.customer} and expected this.</p></section>
    </>}
    {!stopped && view && phase === 'idle' && view.status !== 'ready' && <Outcome view={view} work={work} />}
    <footer><Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link></footer>
  </main>;
}

function Outcome({ view, work }: { view: Exclude<View, { status: 'ready' }>; work: string }) {
  if (view.status === 'paid') return <section role="status"><h1>Thank you. It’s paid.</h1>
    <p>You paid <strong>{money(view.amount_cents)}</strong> for {view.customer}’s {work}: {view.vehicle}.</p>
    <p>{view.customer} can see that it’s paid. Skycar holds the money until the job is finished. You can close this page.</p></section>;
  if (view.status === 'refunding') return <section role="status"><h1>Your refund is on its way</h1><p>We’ve asked our payment provider to refund {money(view.amount_cents)} to the card you paid with.</p></section>;
  if (view.status === 'refunded') return <section role="status"><h1>You’ve been refunded</h1><p>{money(view.amount_cents)} went back to the card you paid with. Banks usually show it within 5–10 business days.</p></section>;
  return <section role="status"><h1>{view.status === 'expired' ? 'This link has run out' : 'There’s nothing to pay here'}</h1>
    <p>{view.status === 'expired' ? `It wasn’t paid in time, and nothing was charged. Ask ${view.customer} to send you a new link.` : `The booking has changed or was already paid another way. You haven’t been charged on this page. Ask ${view.customer} if you’re not sure.`}</p></section>;
}
