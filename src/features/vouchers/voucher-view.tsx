"use client";
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ApplicationApiError, applicationApi } from '@/features/technician/application-api';
import { isVoucherToken, lastDay, readVoucher, voucherMoney, voucherState } from '@/domain/vouchers/voucher.mjs';
import { VoucherCard } from './voucher-card';
import './vouchers.css';

type Loaded = { voucher: ReturnType<typeof readVoucher>; justPaid: boolean };

async function open(): Promise<Loaded> {
  const url = new URL(window.location.href), session = url.searchParams.get('checkout_session');
  let token = url.hash.slice(1);
  if (session) {
    const result = await applicationApi(`/api/v1/vouchers?session=${encodeURIComponent(session)}`) as { status?: string; token?: string } | null;
    if (result?.status === 'not_paid') throw new Error('Your payment wasn’t completed, so no voucher was made. You can try again.');
    if (result?.status !== 'paid' || !isVoucherToken(result.token)) throw new Error('We got a payment we need to check. Please don’t pay again. Contact Skycar and we’ll sort it out.');
    token = result.token ?? '';
    // Keep the private link in the address bar, so it can be saved or bookmarked.
    window.history.replaceState(null, '', `/vouchers/view#${token}`);
  }
  if (!isVoucherToken(token)) throw new ApplicationApiError('This voucher link isn’t complete. Open the whole link from your email.', 404);
  return { voucher: readVoucher(await applicationApi('/api/v1/vouchers/view', { token })), justPaid: !!session };
}

export function VoucherView() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  useEffect(() => {
    let live = true;
    open().then(result => { if (live) setLoaded(result); }, caught => { if (live) setError(caught instanceof Error ? caught.message : 'We couldn’t open this voucher.'); });
    return () => { live = false; };
  }, []);

  async function share() {
    const url = window.location.href;
    try {
      if (navigator.share) { await navigator.share({ title: 'Skycar gift voucher', url }); return; }
      await navigator.clipboard.writeText(url); setCopied('Link copied. Anyone with it can use the voucher.');
    } catch (caught) { if (!(caught instanceof DOMException && caught.name === 'AbortError')) setCopied('Copy the link from your address bar.'); }
  }

  const voucher = loaded?.voucher, state = voucher && voucherState(voucher);
  return <main className="voucher-shell voucher-view" id="main-content">
    <nav className="voucher-nav" aria-label="Main navigation"><Link className="voucher-wordmark" href="/" aria-label="Skycar home">skycar<span>●</span></Link></nav>
    {!voucher && !error && <p role="status">Opening your voucher…</p>}
    {error && <><h1>We couldn’t open the voucher</h1><p role="alert">{error}</p></>}
    {voucher && <>
      <h1 className="voucher-screen">{loaded?.justPaid ? 'Your voucher is ready' : `A gift for ${voucher.recipient_name}`}</h1>
      <VoucherCard amountCents={voucher.amount_cents} recipient={voucher.recipient_name} buyer={voucher.buyer_name} message={voucher.message} code={voucher.code} expiresAt={voucher.expires_at} />
      <p className="voucher-balance" role="status">{state === 'ready' ? (voucher.balance_cents < voucher.amount_cents ? `${voucherMoney(voucher.balance_cents)} left to use by ${lastDay(voucher.expires_at)}.` : `Use it by ${lastDay(voucher.expires_at)}.`)
        : state === 'used' ? 'This voucher has been fully used.' : state === 'expired' ? 'This voucher has expired.' : 'This voucher was refunded, so it can’t be used.'}</p>
      {state === 'ready' && <>
        <div className="voucher-actions voucher-screen"><button className="voucher-primary" type="button" onClick={() => window.print()}>Print</button><button className="voucher-secondary" type="button" onClick={() => void share()}>Share the link</button></div>
        {copied && <p role="status" className="voucher-screen">{copied}</p>}
        <section className="voucher-how"><h2>How to use it</h2><ol><li>Ask for a repair or clean at Skycar and choose a quote.</li><li>When your booking is confirmed, enter the code before you pay.</li><li>If the job costs less than the voucher, the rest stays on it. If it costs more, pay the difference by card.</li></ol>
          <p>Anyone with the code can use the voucher, so keep it safe. It can’t be swapped for cash.</p></section>
      </>}
    </>}
  </main>;
}
