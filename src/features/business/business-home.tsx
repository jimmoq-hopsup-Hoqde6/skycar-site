"use client";
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BUSINESS_KINDS, businessKindName, readBusinessAccount } from '@/domain/business/account.mjs';
import { ApplicationInputError } from '@/domain/technician/application.mjs';
import { BusinessApiError, businessApi, isBusiness, type Business } from './business-api';
import { BusinessCars } from './business-cars';
import '@/features/garage/garage.css';
import './business.css';
import { SkycarHome } from '@/components/skycar-logo';

type Own = { email: string | null; business: Business | null };
const PATH = '/api/v1/business/account';
const NEXT = '?next=%2Fbusiness';
function readOwn(value: unknown): Own {
  const own = value as Own | null;
  if (!own || (own.business !== null && !isBusiness(own.business))) throw new Error('We couldn’t check your business account. Please try again.');
  return own;
}

export function BusinessHome({ accountsOpen }: { accountsOpen: boolean }) {
  const [own, setOwn] = useState<Own | null>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const latest = useRef(0);
  const fail = (caught: unknown) => {
    setError(caught instanceof Error ? caught.message : 'Please try again.');
    setStatus(caught instanceof BusinessApiError ? caught.status : 0);
    if (caught instanceof BusinessApiError) { setFields(caught.fieldErrors); if ([401, 403].includes(caught.status)) setOwn(null); }
  };
  const load = useCallback(async () => {
    const run = ++latest.current;
    try { const next = readOwn(await businessApi(PATH)); if (run === latest.current) { setOwn(next); setError(''); setStatus(200); } }
    catch (caught) { if (run === latest.current) fail(caught); }
  }, []);
  useEffect(() => {
    const refresh = () => void load();
    queueMicrotask(refresh);
    // Someone else may have signed in on this device meanwhile, or staff may have decided.
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [load]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setError(''); setFields({});
    let body: object;
    try { body = readBusinessAccount(Object.fromEntries(['kind', 'business_name', 'abn', 'contact_name', 'phone'].map(name => [name, String(form.get(name) ?? '')]))); }
    catch (caught) {
      if (caught instanceof ApplicationInputError) setFields(caught.fieldErrors);
      setError('Check the highlighted details.');
      return;
    }
    setBusy(true);
    try { await businessApi(PATH, body); setEditing(false); await load(); }
    catch (caught) { fail(caught); }
    setBusy(false);
  }

  const business = own?.business ?? null;
  const showForm = own && (!business || business.status === 'declined' || (business.status === 'pending' && editing));
  const field = (name: string) => ({ name, 'aria-invalid': fields[name] ? true : undefined, 'aria-describedby': fields[name] ? `${name}-error` : undefined });
  const note = (name: string) => fields[name] ? <span className="field-error" id={`${name}-error`}>{fields[name]}</span> : null;

  return <main className="garage-shell business-shell">
    <nav className="garage-nav" aria-label="Main navigation"><SkycarHome/><div className="garage-nav-links"><Link href="/garage">Garage</Link><Link href="/garage/jobs">My Jobs</Link></div></nav>
    <header className="garage-header"><div><p className="eyebrow">SKYCAR FOR BUSINESS</p><h1>{business?.status === 'approved' ? business.business_name : 'All your cars, one account'}</h1>
      <p>{business?.status === 'approved' ? `${businessKindName(business.kind)} · ABN ${business.abn}` : 'For car dealers and fleets. Keep your cars together and book repairs and cleaning for each one.'}</p></div></header>
    {error && <section className="form-error" role="alert"><p>{error}</p>{status !== 401 && !own && <button type="button" className="secondary-button" onClick={() => void load()}>Try again</button>}{status === 403 && <p><Link href="/auth/sign-out">Sign out</Link> and use a customer account.</p>}</section>}
    {status === null && !error && <p role="status">Checking your account…</p>}
    {status === 401 && <section className="garage-editor"><h2>First, sign in</h2><p className="muted">A business account starts with a normal Skycar account.</p>
      <p className="editor-actions">{accountsOpen && <Link className="primary-button business-button" href={`/auth/sign-up${NEXT}`}>Create an account</Link>}<Link className="secondary-button business-button" href={`/auth/sign-in${NEXT}`}>{accountsOpen ? 'I already have one' : 'Sign in'}</Link></p></section>}
    {business?.status === 'approved' && <BusinessCars key={own?.email} />}
    {business?.status === 'pending' && !editing && <section className="garage-editor" role="status"><h2>We’re checking your details</h2>
      <p>Skycar will check your ABN and may call you on {business.phone}. Come back to this page to see the result.</p>
      <p className="muted">You can add cars to your Garage and book jobs in the meantime.</p>
      <p className="editor-actions"><Link className="primary-button business-button" href="/garage">Add cars to your Garage</Link><button type="button" className="secondary-button" onClick={() => setEditing(true)}>Change my details</button></p></section>}
    {business?.status === 'declined' && <section className="form-error" role="status"><h2>We couldn’t approve this yet</h2><p>{business.decision_note}</p><p>You can update your details and send them again.</p></section>}
    {showForm && <form className="garage-editor" onSubmit={submit} noValidate key={`${own.email}:${business?.revision ?? 0}`}
      onChange={event => { const { name } = event.target as unknown as HTMLInputElement; setFields(current => Object.fromEntries(Object.entries(current).filter(([key]) => key !== name))); }}>
      <h2>{business ? 'Update your details' : 'Tell us about your business'}</h2>
      <p className="muted">Signed in as {own.email}</p>
      <fieldset className="vehicle-fields" disabled={busy}><legend className="sr-only">Business details</legend>
        <label>Kind of business<select {...field('kind')} defaultValue={business?.kind ?? ''}><option value="" disabled>Choose one</option>{BUSINESS_KINDS.map(kind => <option key={kind.id} value={kind.id}>{kind.name}</option>)}</select>{note('kind')}</label>
        <label>Business name<input {...field('business_name')} autoComplete="organization" defaultValue={business?.business_name} />{note('business_name')}</label>
        <label>ABN<input {...field('abn')} inputMode="numeric" defaultValue={business?.abn} />{note('abn')}</label>
        <label>Your full name<input {...field('contact_name')} autoComplete="name" defaultValue={business?.contact_name} />{note('contact_name')}</label>
        <label>Phone<input {...field('phone')} type="tel" autoComplete="tel" defaultValue={business?.phone} />{note('phone')}</label>
      </fieldset>
      <p className="muted">Skycar uses these details to check your business. See our <Link href="/privacy">privacy policy</Link> and <Link href="/terms">terms</Link>.</p>
      <button type="submit" className="primary-button" disabled={busy}>{busy ? 'Sending…' : 'Send for approval'}</button>
    </form>}
    {own && <footer className="garage-footer"><Link href="/auth/sign-out">Sign out on this device</Link></footer>}
  </main>;
}
