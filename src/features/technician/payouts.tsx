"use client";
// Technician payout setup (#54). Bank details and ID are entered on Stripe's own form, never in Skycar.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import './inbox.css';

type Payout = { status: 'disabled' | 'not_started' | 'incomplete' | 'in_review' | 'ready' };

const copy: Record<Payout['status'], { title: string; body: string; action?: string }> = {
  disabled: { title: 'Payouts aren’t switched on yet', body: 'Skycar will let you know when online payments start.' },
  not_started: { title: 'Set up your payouts', body: 'Customers pay through Skycar when they book. Skycar holds the payment and releases your share once the job is done and the customer has confirmed the work. Setup takes about five minutes on Stripe’s secure form: you’ll need your ABN, bank account and photo ID.', action: 'Set up payouts' },
  incomplete: { title: 'Finish your payout setup', body: 'Stripe still needs a few details before customers can pay you.', action: 'Continue setup' },
  in_review: { title: 'Stripe is checking your details', body: 'This usually takes a few minutes, sometimes a day or two. You can check or update what you entered.', action: 'Check details' },
  ready: { title: 'Payouts are ready', body: 'Your share of each job (minus Skycar’s service fee) is released once the customer confirms the work, then Stripe pays it into your bank account. If a customer reports a problem, Skycar reviews it before anything is released.', action: 'View payouts on Stripe' },
};

export function TechnicianPayouts() {
  const [payout, setPayout] = useState<Payout | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const response = await fetch('/api/v1/technician/payouts', { cache: 'no-store', credentials: 'same-origin' });
        const body = await response.json().catch(() => null);
        if (!response.ok) { setError(body?.error?.message ?? 'Payout details couldn’t load. Refresh to try again.'); return; }
        setPayout(body.data);
      } catch { setError('Payout details couldn’t load. Refresh to try again.'); }
    })();
  }, []);

  async function open() {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/v1/technician/payouts', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const body = await response.json().catch(() => null);
      if (!response.ok || typeof body?.data?.url !== 'string') throw new Error('link');
      window.location.assign(body.data.url);
    } catch {
      setBusy(false);
      setError('Stripe couldn’t be opened. Please try again in a moment.');
    }
  }

  const view = payout ? copy[payout.status] : null;
  return (
    <main className="technician-shell">
      <nav className="technician-nav" aria-label="Technician navigation"><Link className="technician-wordmark" href="/technician/jobs">skycar<span>●</span></Link><Link href="/technician/jobs">My work</Link><Link href="/technician/availability">Availability</Link><Link href="/technician/payouts" aria-current="page">Payouts</Link><Link href="/auth/sign-out">Sign out</Link></nav>
      <section className="technician-panel" aria-live="polite">
        <p className="technician-eyebrow">PAYOUTS</p>
        {!view && !error && <p>Loading…</p>}
        {view && <><h1>{view.title}</h1><p>{view.body}</p>{view.action && <button type="button" className="care-entry-button" disabled={busy} onClick={() => void open()}>{busy ? 'Opening Stripe…' : view.action}</button>}</>}
        {error && <p role="alert">{error}</p>}
      </section>
    </main>
  );
}
