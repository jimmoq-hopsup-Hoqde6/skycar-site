"use client";
// Pay for a confirmed booking inside Skycar (#54). Stripe's embedded checkout handles the card details;
// this page never sees them.
import { useCallback, useEffect, useRef, useState } from 'react';
import { money } from './types';

type Status = { status: 'disabled' | 'not_due' | 'unavailable' | 'due' | 'paid' | 'released' | 'refunded'; amount_cents?: number; service_fee_cents?: number; paid_at?: string; publishable_key?: string };
type EmbeddedCheckout = { mount: (el: HTMLElement) => void; destroy: () => void };
type StripeJs = { initEmbeddedCheckout: (options: { fetchClientSecret: () => Promise<string> }) => Promise<EmbeddedCheckout> };
declare global { interface Window { Stripe?: (key: string) => StripeJs } }

const PAYABLE = ['scheduled', 'in_progress', 'completed'];

function loadStripeJs(): Promise<void> {
  if (window.Stripe) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-skycar-stripe]');
    const script = existing ?? Object.assign(document.createElement('script'), { src: 'https://js.stripe.com/v3/', async: true });
    script.dataset.skycarStripe = '1';
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener('error', () => reject(new Error('stripe_js')), { once: true });
    if (!existing) document.head.appendChild(script);
  });
}

export function JourneyPayment({ id, state }: { id: string; state: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const mountRef = useRef<HTMLDivElement>(null);
  const checkout = useRef<EmbeddedCheckout | null>(null);
  const returned = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('payment') === 'done';

  const refresh = useCallback(async () => {
    const response = await fetch(`/api/v1/care/journey/${id}/payment`, { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) throw new Error('status');
    const body = await response.json();
    setStatus(body.data as Status);
    return body.data as Status;
  }, [id]);

  // Inlined at build time: without a Stripe key payments are off, so the box never asks the server.
  const configured = Boolean(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);
  useEffect(() => {
    if (!configured || !PAYABLE.includes(state)) return;
    let stop = false, tries = 0;
    const tick = async () => {
      try {
        const next = await refresh();
        // After returning from checkout, the webhook may take a few seconds to confirm.
        if (!stop && returned && next.status === 'due' && tries++ < 10) setTimeout(tick, 2000);
      } catch { if (!stop) setError('We couldn’t load the payment details. Refresh to try again.'); }
    };
    void tick();
    return () => { stop = true; checkout.current?.destroy(); checkout.current = null; };
  }, [configured, state, refresh, returned]);

  async function pay() {
    setError('');
    if (!status?.publishable_key) return;
    try {
      await loadStripeJs();
      if (!window.Stripe || !mountRef.current) throw new Error('stripe_js');
      const stripe = window.Stripe(status.publishable_key);
      checkout.current?.destroy();
      checkout.current = await stripe.initEmbeddedCheckout({
        fetchClientSecret: async () => {
          const response = await fetch(`/api/v1/care/journey/${id}/payment`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' });
          const body = await response.json().catch(() => null);
          if (!response.ok || typeof body?.data?.client_secret !== 'string') throw new Error('checkout');
          return body.data.client_secret;
        },
      });
      setOpen(true);
      checkout.current.mount(mountRef.current);
    } catch {
      setOpen(false);
      setError('Payment couldn’t start. Please try again in a moment.');
      void refresh().catch(() => {});
    }
  }

  if (!PAYABLE.includes(state) || !status || status.status === 'disabled' || status.status === 'not_due') {
    return error ? <p role="alert" className="care-help">{error}</p> : null;
  }
  return (
    <section className="journey-panel journey-payment" aria-live="polite">
      <p className="eyebrow">PAYMENT</p>
      {status.status === 'paid' || status.status === 'released' || status.status === 'refunded' ? (
        <>
          <h2>{status.status === 'released' ? 'Paid — released to your technician' : status.status === 'refunded' ? 'Payment refunded' : 'Paid — held securely by Skycar'}</h2>
          <p>
            {money(status.amount_cents ?? 0)} received{status.paid_at ? ` on ${new Date(status.paid_at).toLocaleDateString('en-AU', { timeZone: 'Australia/Adelaide', day: 'numeric', month: 'long' })}` : ''}.{' '}
            {status.status === 'paid' && 'We release it to your technician only after the job is done and you’ve checked and confirmed the work.'}
            {status.status === 'released' && 'You confirmed the work, so the payment has gone to your technician.'}
            {status.status === 'refunded' && 'The payment has been returned to your card.'}
          </p>
        </>
      ) : (
        <>
          <h2>{returned ? 'Confirming your payment…' : `Pay ${money(status.amount_cents ?? 0)}`}</h2>
          {!!status.service_fee_cents && <p className="care-help">Includes a {money(status.service_fee_cents)} Skycar service fee.</p>}
          <div className="journey-payment-trust">
            <h3>Your payment is protected</h3>
            <ul>
              <li>Skycar holds your payment securely. Your technician isn’t paid yet.</li>
              <li>The money is released only after the job is done and you’ve checked and confirmed the work.</li>
              <li>If something isn’t right, report it on this page and nothing is released until Skycar has sorted it out with you.</li>
            </ul>
          </div>
          {status.status === 'unavailable' && <p>Online payment for this booking isn’t ready yet. We’ll let you know when you can pay.</p>}
          {status.status === 'due' && !open && !returned && <button className="care-entry-button" type="button" onClick={() => void pay()}>Pay securely</button>}
          <p className="care-help">Card payment by Stripe. Skycar never sees your card details.</p>
        </>
      )}
      <div ref={mountRef} hidden={!open || status.status !== 'due'} />
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
