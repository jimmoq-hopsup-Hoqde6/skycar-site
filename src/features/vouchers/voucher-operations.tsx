"use client";
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ApplicationApiError, applicationApi } from '@/features/technician/application-api';
import { displayCode, lastDay, readStaffVouchers, voucherMoney, voucherState } from '@/domain/vouchers/voucher.mjs';
import './vouchers.css';

type Item = ReturnType<typeof readStaffVouchers>[number];
const PATH = '/api/v1/operations/vouchers';

function summary(item: Item) {
  const state = voucherState(item);
  const now = item.status === 'refunding' ? 'Refund on its way. It can’t be used.' : { refunded: 'Refunded.', expired: 'Expired.', used: 'Fully used.', ready: `${voucherMoney(item.balance_cents)} left. Use by ${lastDay(item.expires_at)}.` }[state];
  return `${now}${item.emails === 'failed' ? ' An email didn’t arrive.' : ''}`;
}

/** Staff find a voucher, open it to send its link again, and refund an unused one. */
export function VoucherOperations() {
  const [list, setList] = useState<Item[] | null>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [signIn, setSignIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<Item | null>(null);
  const [reason, setReason] = useState('');
  const load = useCallback(async (term: string) => {
    try {
      const data = await applicationApi(`${PATH}${term ? `?search=${encodeURIComponent(term)}` : ''}`) as { vouchers?: unknown } | null;
      setList(readStaffVouchers(data?.vouchers)); setSignIn(false); return true;
    } catch (caught) {
      setList(null); setSignIn(caught instanceof ApplicationApiError && caught.status === 401);
      setError(caught instanceof Error ? caught.message : 'Vouchers could not be loaded.'); return false;
    }
  }, []);
  useEffect(() => { queueMicrotask(() => void load('')); }, [load]);

  async function refund(item: Item, why?: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    let problem = '';
    try {
      const result = await applicationApi(PATH, { id: item.id, ...(why ? { reason: why } : {}) }) as { status?: string } | null;
      setNotice(result?.status === 'refunded' ? `${voucherMoney(item.amount_cents)} refunded to ${item.buyer_name}.` : result?.status === 'refunding' ? 'Stripe hasn’t confirmed the refund yet. The voucher can’t be used. Check again soon.' : 'Stripe refused the refund, so the voucher still works.');
      setChosen(null); setReason('');
    } catch (caught) { problem = caught instanceof Error ? caught.message : 'Please try again.'; }
    if (await load(search.trim()) && problem) setError(problem);
    setBusy(false);
  }

  return <main className="voucher-shell voucher-staff" id="main-content">
    <nav className="voucher-nav" aria-label="Operations"><Link className="voucher-wordmark" href="/" aria-label="Skycar home">skycar<span>●</span></Link><Link href="/operations/care">Requests</Link></nav>
    <h1>Gift vouchers</h1>
    <form className="voucher-search" role="search" onSubmit={event => { event.preventDefault(); setError(''); setNotice(''); void load(search.trim()); }}><label className="voucher-field">Name, email or code<input type="search" value={search} maxLength={254} onChange={event => setSearch(event.target.value)} /></label><button className="voucher-secondary" type="submit" disabled={busy}>Search</button></form>
    {error && <p role="alert" className="voucher-error">{error}{signIn && <> <Link href="/auth/sign-in?next=%2Foperations%2Fvouchers">Sign in</Link></>}</p>}
    {notice && <p role="status">{notice}</p>}
    {!list && !error && <p role="status">Loading…</p>}
    {list && !list.length && <p>No vouchers found.</p>}
    {!!list?.length && <ul className="voucher-list">{list.map(item => <li key={item.id}>
      <div><strong>{voucherMoney(item.amount_cents)} for {item.recipient_name}</strong><p>{summary(item)}</p><p className="voucher-help">{displayCode(item.code)} · Bought by {item.buyer_name}, {item.buyer_email}{item.recipient_email ? ` · Sent to ${item.recipient_email}` : ''}</p></div>
      <div className="voucher-actions"><a className="voucher-secondary" href={`/vouchers/view#${item.view_token}`} target="_blank" rel="noreferrer" aria-label={`Open the voucher for ${item.recipient_name}`}>Open</a>
        {item.status === 'refunding' ? <button className="voucher-secondary" type="button" disabled={busy} onClick={() => void refund(item)}>Check refund</button>
          : item.refundable && <button className="voucher-secondary" type="button" disabled={busy} aria-label={`Refund the voucher for ${item.recipient_name}`} onClick={() => { setChosen(item); setReason(''); }}>Refund</button>}</div>
      {chosen?.id === item.id && <form className="voucher-refund" onSubmit={event => { event.preventDefault(); void refund(item, reason.trim()); }}><p>This refunds {voucherMoney(item.amount_cents)} to the card it was bought with. The voucher stops working straight away.</p><label className="voucher-field">Reason<input required minLength={10} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label><div className="voucher-actions"><button className="voucher-primary" type="submit" disabled={busy}>Refund {voucherMoney(item.amount_cents)}</button><button className="voucher-secondary" type="button" disabled={busy} onClick={() => setChosen(null)}>Keep the voucher</button></div></form>}
    </li>)}</ul>}
    {list?.length === 100 && <p className="voucher-help">Showing the latest 100. Search to find older ones.</p>}
  </main>;
}
