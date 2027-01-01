"use client";
/* eslint-disable @next/next/no-img-element -- Private photos are never sent to the image optimizer. */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { date } from '@/features/care/journey/types';
import { applicationApi, ApplicationApiError, isApplication, serviceNames, type ReviewApplication } from './application-api';
import { RepairPhotoReview } from './repair-photo-review';
import { ChangeReview } from './change-review';
import { loadPhoneQueue, PhoneReview, type PhoneQueue } from './phone-review';
import { PhotoReview } from './photo-review';
import { photoUrl } from './profile-photo';
import { MembershipReview } from './membership-review';
import { ReserveReview } from './reserve-review';
import { PackReview } from '@/features/goals/pack-review';
import './inbox.css';
import './profile-photo.css';
import './application.css';
import { SkycarHome } from '@/components/skycar-logo';

// A contractor's business name is only a short form of their own name, so staff see the full one.
const applicantName = (item: ReviewApplication) => item.applicant_kind === 'contractor' ? item.contact_name : item.business_name;

function readList(value: unknown): ReviewApplication[] {
  const list = (value as { applications?: unknown } | null)?.applications;
  if (!Array.isArray(list) || list.some(item => !isApplication(item) || typeof (item as ReviewApplication).id !== 'string')) throw new Error('The applications could not be verified. Please refresh.');
  return list as ReviewApplication[];
}

export function TechnicianApplications({ businesses = false }: { businesses?: boolean }) {
  const [list, setList] = useState<ReviewApplication[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [denied, setDenied] = useState(false);
  const [phones, setPhones] = useState<PhoneQueue | null>(null);
  const fail = (caught: unknown) => {
    setError(caught instanceof Error ? caught.message : 'Please try again.');
    if (caught instanceof ApplicationApiError && [401, 403].includes(caught.status)) { setList(null); setPhones(null); setDenied(true); setNotice(''); }
  };
  const load = useCallback(async () => {
    try { setList(readList(await applicationApi('/api/v1/operations/technician-applications'))); setDenied(false); }
    catch (caught) { fail(caught); return; }
    try { setPhones(await loadPhoneQueue()); } catch (caught) { setError(caught instanceof Error ? caught.message : 'The mobile numbers could not be loaded.'); }
  }, []);
  useEffect(() => {
    const refresh = () => void load();
    queueMicrotask(refresh);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [load]);

  async function decide(application: ReviewApplication, decision: 'approved' | 'declined', note?: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await applicationApi('/api/v1/operations/technician-applications', { id: application.id, revision: application.revision, decision, ...(decision === 'approved' ? { details_verified: true } : { note }) });
      setNotice(decision === 'approved' ? `${applicantName(application)} is approved and can now be invited to jobs.` : `${applicantName(application)} was declined. They can see your reason.`);
    } catch (caught) { fail(caught); }
    await load();
    setBusy(false);
  }

  const pending = list?.filter(item => item.status === 'pending') ?? [];
  const decided = list?.filter(item => item.status !== 'pending') ?? [];
  return <main className="technician-shell">
    <nav className="technician-nav application-nav" aria-label="Operations navigation"><SkycarHome href="/operations/care"/><Link href="/operations/dashboard">Dashboard</Link><Link href="/operations/care">Requests</Link><Link href="/operations/technicians" aria-current="page">Technicians</Link><Link href="/operations/news">News</Link>{businesses && <Link href="/operations/businesses">Businesses</Link>}<Link href="/auth/sign-out">Sign out</Link></nav>
    <header><p className="technician-eyebrow">PRIVATE OPERATIONS</p><h1>Technicians</h1><p>Nobody can see or take jobs until you approve them here.</p></header>
    {error && <section className="technician-error" role="alert"><p>{error}</p>{denied && <Link href="/auth/sign-in?next=%2Foperations%2Ftechnicians">Sign in with a Skycar staff account</Link>}</section>}
    {notice && <section className="technician-panel" role="status"><p>{notice}</p></section>}
    {!list && !error && <p role="status">Loading applications…</p>}
    {list && <h2>Applications</h2>}
    {list && !pending.length && <section className="technician-panel"><h3>Nothing to review</h3><p>New applications appear here.</p></section>}
    {pending.map(item => <article className="technician-panel" key={`${item.id}:${item.revision}`} aria-label={applicantName(item)}>
      <p className="technician-eyebrow">APPLIED {date(item.submitted_at)}</p><h2>{applicantName(item)}</h2><p>{item.description}</p>
      {item.photo_id ? <div className="profile-photo-check"><figure><img src={photoUrl(item.photo_id)} alt={`Photo from ${item.contact_name}`}/></figure></div> : <p role="status">No photo yet. Decline, and ask them to add one.</p>}
      <dl className="application-details">
        {item.applicant_kind === 'contractor' && <><dt>Applying as</dt><dd>Premium Skycar contractor, no business name. Customers will see “{item.business_name}”.</dd></>}
        <dt>Name</dt><dd>{item.contact_name}</dd><dt>Phone</dt><dd>{item.phone}</dd><dt>Email</dt><dd>{item.email}</dd>
        <dt>ABN</dt><dd>{item.abn} · <a href={`https://abr.business.gov.au/ABN/View?abn=${encodeURIComponent(item.abn)}`} target="_blank" rel="noreferrer">Check on the ABN register</a>{phones?.same_abn[item.id] && <><br/><strong>Same ABN as {phones.same_abn[item.id].join(', ')}.</strong> That’s fine for two people in one business. Ask, if it could be the same person again.</>}</dd>
        <dt>Services</dt><dd>{serviceNames(item.services)}</dd><dt>Postcodes</dt><dd>{item.postcodes.join(', ')}</dd>
        <dt>Insurance</dt><dd>{item.insurer}, policy {item.insurance_policy_number}, until {item.insurance_valid_until}</dd>
      </dl>
      <form onSubmit={event => { event.preventDefault(); void decide(item, 'approved'); }}>
        <label className="technician-check"><input type="checkbox" required disabled={busy} /> It’s a clear photo of them and matches the photo ID they showed me. I checked their insurance certificate and {item.applicant_kind === 'contractor' ? 'that the ABN is active in their own name' : 'ABN'}. I didn’t keep a copy of the ID.</label>
        <button type="submit" className="application-submit" disabled={busy}>Approve technician</button>
      </form>
      <form onSubmit={event => { event.preventDefault(); void decide(item, 'declined', String(new FormData(event.currentTarget).get('note'))); }}>
        <label>Reason, shown to the applicant<textarea name="note" rows={2} minLength={10} maxLength={500} required disabled={busy} /></label>
        <button type="submit" className="application-secondary" disabled={busy}>Decline</button>
      </form>
    </article>)}
    {!!decided.length && <section className="technician-panel"><h2>Already decided</h2><ul>{decided.map(item => <li key={item.id}>{applicantName(item)}{item.applicant_kind === 'contractor' && ' (contractor)'}: {item.status}{item.decision_note && ` (${item.decision_note})`}</li>)}</ul></section>}
    {list && phones && <PhoneReview queue={phones} reload={load} />}
    {list && <ChangeReview />}
    {list && <PhotoReview />}
    {list && <><PackReview kind="technicians"/><PackReview kind="customers"/></>}
    {list && <RepairPhotoReview />}
    {list && <MembershipReview />}
    {list && <ReserveReview />}
  </main>;
}
