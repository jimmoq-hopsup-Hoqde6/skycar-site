"use client";
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { businessKindName } from '@/domain/business/account.mjs';
import { date } from '@/features/care/journey/types';
import { BusinessApiError, businessApi, isBusiness, type ReviewBusiness } from './business-api';
import '@/features/technician/inbox.css';
import '@/features/technician/application.css';
import { SkycarHome } from '@/components/skycar-logo';

const PATH = '/api/v1/operations/business-accounts';
function readList(value: unknown): ReviewBusiness[] {
  const list = (value as { businesses?: unknown } | null)?.businesses;
  if (!Array.isArray(list) || list.some(item => !isBusiness(item) || typeof (item as ReviewBusiness).id !== 'string' || !Number.isInteger((item as ReviewBusiness).cars))) throw new Error('The businesses could not be verified. Please refresh.');
  return list as ReviewBusiness[];
}

export function BusinessReview() {
  const [list, setList] = useState<ReviewBusiness[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [denied, setDenied] = useState(false);
  const fail = (caught: unknown) => {
    setError(caught instanceof Error ? caught.message : 'Please try again.');
    if (caught instanceof BusinessApiError && [401, 403].includes(caught.status)) { setList(null); setDenied(true); setNotice(''); }
  };
  const load = useCallback(async () => {
    try { setList(readList(await businessApi(PATH))); setDenied(false); return true; }
    catch (caught) { fail(caught); return false; }
  }, []);
  useEffect(() => {
    const refresh = () => void load().then(loaded => { if (loaded) setError(''); });
    queueMicrotask(refresh);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [load]);

  async function decide(item: ReviewBusiness, decision: 'approved' | 'declined', note?: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await businessApi(PATH, { id: item.id, revision: item.revision, decision, ...(decision === 'approved' ? { details_verified: true } : { note }) });
      setNotice(decision === 'approved' ? `${item.business_name} is approved.` : `${item.business_name} was declined. They can see your reason.`);
    } catch (caught) { fail(caught); }
    await load();
    setBusy(false);
  }

  const pending = list?.filter(item => item.status === 'pending') ?? [];
  const approved = list?.filter(item => item.status === 'approved') ?? [];
  const declined = list?.filter(item => item.status === 'declined') ?? [];
  return <main className="technician-shell">
    <nav className="technician-nav application-nav" aria-label="Operations navigation"><SkycarHome href="/operations/care"/><Link href="/operations/care">Requests</Link><Link href="/operations/technicians">Technicians</Link><Link href="/operations/news">News</Link><Link href="/operations/businesses" aria-current="page">Businesses</Link><Link href="/auth/sign-out">Sign out</Link></nav>
    <header><p className="technician-eyebrow">PRIVATE OPERATIONS</p><h1>Businesses</h1><p>Car dealers and fleets asking for a business account.</p></header>
    {error && <section className="technician-error" role="alert"><p>{error}</p>{denied && <Link href="/auth/sign-in?next=%2Foperations%2Fbusinesses">Sign in with a Skycar staff account</Link>}</section>}
    {notice && <section className="technician-panel" role="status"><p>{notice}</p></section>}
    {!list && !error && <p role="status">Loading businesses…</p>}
    {list && !pending.length && <section className="technician-panel"><h2>Nothing to review</h2><p>New businesses appear here.</p></section>}
    {pending.map(item => <article className="technician-panel" key={`${item.id}:${item.revision}`} aria-label={item.business_name}>
      <p className="technician-eyebrow">SENT {date(item.submitted_at)}</p><h2>{item.business_name}</h2>
      <dl className="application-details">
        <dt>Kind</dt><dd>{businessKindName(item.kind)}</dd><dt>Name</dt><dd>{item.contact_name}</dd><dt>Phone</dt><dd>{item.phone}</dd><dt>Email</dt><dd>{item.email}</dd>
        <dt>ABN</dt><dd>{item.abn} · <a href={`https://abr.business.gov.au/ABN/View?abn=${encodeURIComponent(item.abn)}`} target="_blank" rel="noreferrer">Check on the ABN register</a></dd>
        <dt>Cars so far</dt><dd>{item.cars}</dd>
      </dl>
      <form onSubmit={event => { event.preventDefault(); void decide(item, 'approved'); }}>
        <label className="technician-check"><input type="checkbox" required disabled={busy} /> I checked the ABN and spoke to the business.</label>
        <button type="submit" className="application-submit" disabled={busy}>Approve business</button>
      </form>
      <form onSubmit={event => { event.preventDefault(); void decide(item, 'declined', String(new FormData(event.currentTarget).get('note'))); }}>
        <label>Reason, shown to the business<textarea name="note" rows={2} minLength={10} maxLength={500} required disabled={busy} /></label>
        <button type="submit" className="application-secondary" disabled={busy}>Decline</button>
      </form>
    </article>)}
    {!!approved.length && <section className="technician-panel"><h2>Approved</h2><ul>{approved.map(item => <li key={item.id}>{item.business_name} ({businessKindName(item.kind)}), {item.cars} {item.cars === 1 ? 'car' : 'cars'}. {item.contact_name}, {item.phone}</li>)}</ul></section>}
    {!!declined.length && <section className="technician-panel"><h2>Declined</h2><ul>{declined.map(item => <li key={item.id}>{item.business_name}: {item.decision_note}</li>)}</ul></section>}
  </main>;
}
