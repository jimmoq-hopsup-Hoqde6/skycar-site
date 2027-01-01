"use client";
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import type { PhoneState } from '@/domain/technician/phone.mjs';
import { ApplicationInputError, contractorPublicName, readTechnicianApplication } from '@/domain/technician/application.mjs';
import { applicationApi, ApplicationApiError, isApplication, type Application } from './application-api';
import { loadPhotoState, PHOTO_ADVICE, PHOTO_USE, PhotoPicker, uploadPhoto } from './profile-photo';
import { MEMBERSHIP_PRICE_CENTS } from '@/domain/technician/membership.mjs';
import { perMonth } from './membership';
import { loadPhone, PhoneCode, phoneReady, PhoneWaiting } from './phone-check';
import { PaymentRule } from './payment-rule';
import './inbox.css';
import './application.css';
import './profile.css';
import { SkycarHome } from '@/components/skycar-logo';

type Own = { email: string | null; technician: boolean; application: Application | null };
function readOwn(value: unknown): Own {
  const own = value as Own | null;
  if (!own || typeof own.technician !== 'boolean' || (own.application !== null && !isApplication(own.application))) throw new Error('We couldn’t check your application. Please try again.');
  return own;
}

type Kind = 'business' | 'contractor';
const KINDS: [Kind, string, string][] = [
  ['business', 'I have a business', 'Customers see your business name.'],
  ['contractor', 'Become a premium Skycar contractor', 'You work under your own name with your own ABN. No business name needed.'],
];

export function TechnicianApplication({ contractors = false }: { contractors?: boolean }) {
  const [own, setOwn] = useState<Own | null>(null);
  const [editing, setEditing] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [savedPhoto, setSavedPhoto] = useState<string | null>(null);
  const [phoneState, setPhoneState] = useState<PhoneState | null>(null);
  const [phone, setPhone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<Kind | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<number | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const fail = (caught: unknown) => {
    setError(caught instanceof Error ? caught.message : 'Please try again.');
    if (caught instanceof ApplicationApiError) { setFields(caught.fieldErrors); setStatus(caught.status); if (caught.status === 401) setOwn(null); }
  };
  const load = useCallback(async () => {
    try {
      const next = readOwn(await applicationApi('/api/v1/technician/application'));
      if (!next.technician) { const { latest } = await loadPhotoState(); setSavedPhoto(latest?.status === 'pending' ? latest.id : null); setPhoneState(await loadPhone()); }
      setOwn(next); setError(''); setStatus(200);
    }
    catch (caught) { fail(caught); }
  }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);

  const application = own?.application ?? null;
  // With one way to apply there is nothing to choose. With two, a first application starts with that choice.
  const kind = contractors ? chosen ?? (application ? application.applicant_kind ?? 'business' : null) : 'business';
  const contractor = kind === 'contractor';
  const publicName = contractorPublicName(name ?? application?.contact_name ?? '');

  // A corrected field stops showing its old message straight away.
  function clearFieldError(event: React.FormEvent<HTMLFormElement>) {
    const { name, value } = event.target as HTMLInputElement;
    if (name === 'contact_name') setName(value);
    setFields(current => Object.fromEntries(Object.entries(current).filter(([field]) => field !== name)));
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '');
    setError(''); setFields({});
    let body: object;
    const missing: Record<string, string> = photo || savedPhoto ? {} : { photo: 'Add a clear photo of yourself.' };
    const given = phone ?? application?.phone ?? '';
    if (phoneState && !phoneReady(phoneState, given)) missing.phone = 'Confirm your mobile number with the code first.';
    setFields(missing);
    try {
      body = readTechnicianApplication({
        ...Object.fromEntries(['contact_name', 'phone', 'abn', 'business_name', 'description', 'insurer', 'insurance_policy_number', 'insurance_valid_until'].map(name => [name, text(name)])),
        ...(contractor ? { applicant_kind: 'contractor' } : {}),
        services: form.getAll('services').map(String),
        postcodes: text('postcodes').split(/[\s,]+/).filter(Boolean),
      });
    } catch (caught) {
      if (caught instanceof ApplicationInputError) setFields({ ...missing, ...caught.fieldErrors });
      setError('Check the highlighted details.');
      return;
    }
    if (Object.keys(missing).length) { setError('Check the highlighted details.'); return; }
    setBusy(true);
    try {
      if (photo) { const { latest } = await uploadPhoto(photo); setSavedPhoto(latest?.id ?? null); setPhoto(null); }
      await applicationApi('/api/v1/technician/application', body); setEditing(false); await load();
    }
    catch (caught) { fail(caught); }
    setBusy(false);
  }

  const showForm = own && !own.technician && (!application || application.status === 'declined' || (application.status === 'pending' && editing));
  const field = (name: string) => ({ name, 'aria-invalid': fields[name] ? true : undefined, 'aria-describedby': fields[name] ? `${name}-error` : undefined, disabled: busy });
  const note = (name: string) => fields[name] ? <span className="application-error" id={`${name}-error`}>{fields[name]}</span> : null;

  return <main className="technician-shell">
    <nav className="technician-nav" aria-label="Main navigation"><SkycarHome/>{own && <Link href="/auth/sign-out">Sign out</Link>}</nav>
    <header><p className="technician-eyebrow">WORK WITH SKYCAR</p><h1>Get car jobs near you</h1><p>Skycar sends you repair and cleaning requests in your area. You set your own price for each job.</p></header>
    {error && <section className="technician-error" role="alert"><p>{error}</p>{status !== 401 && !own && <button type="button" onClick={() => void load()}>Try again</button>}</section>}
    {status === null && !error && <p role="status">Checking your account…</p>}
    {contractors && status === 401 && <section className="technician-panel"><h2>Two ways to join</h2>
      <ul className="application-ways">{KINDS.map(([value, title, detail]) => <li key={value}><strong>{title}</strong><span>{detail}</span></li>)}</ul>
      <p>Skycar checks your ABN and insurance either way.</p></section>}
    {(status === 401 || showForm) && <><section className="technician-panel"><h2>You focus on the job. We take care of the rest.</h2>
      <p>Your first 6 months are a trial, with nothing to pay. After that, you need the Skycar membership to keep receiving jobs. It’s {perMonth(MEMBERSHIP_PRICE_CENTS)}, and you can stop at any time.</p></section><PaymentRule /></>}
    {status === 401 && <section className="technician-panel"><h2>First, create an account</h2><p>Use an email just for your technician work. It can’t be one you book Skycar repairs with.</p>
      <p className="application-actions"><Link className="application-primary" href="/auth/sign-up?next=%2Ftechnician%2Fapply">Create an account</Link><Link href="/auth/sign-in?next=%2Ftechnician%2Fapply">I already have one</Link></p></section>}
    {own?.technician && <section className="technician-panel"><h2>You’re approved</h2><p>Set the days you work and your bank details, then watch for jobs.</p>
      <p className="application-actions"><Link className="application-primary" href="/technician/availability">Set your availability</Link><Link href="/technician/payouts">Set up payouts</Link><Link href="/technician/jobs">See your jobs</Link></p></section>}
    {application?.status === 'pending' && !editing && <section className="technician-panel" role="status"><h2>We’re reviewing your application</h2>
      <p>Skycar will check your details and may call you on {application.phone}. Come back to this page to see the result.</p>
      <button type="button" onClick={() => setEditing(true)}>Change my details</button></section>}
    {application?.status === 'declined' && <section className="technician-panel" role="status"><h2>We couldn’t approve this yet</h2><p>{application.decision_note}</p><p>You can update your details and apply again.</p></section>}
    {showForm && contractors && <section className="technician-panel">
      <fieldset className="application-kinds" disabled={busy}><legend>How do you work?</legend>
        {KINDS.map(([value, title, detail]) => <label className="application-kind" key={value}><input type="radio" name="kind" value={value} checked={kind === value} onChange={() => { setChosen(value); setFields({}); setError(''); }} /><span><strong>{title}</strong><span>{detail}</span></span></label>)}
      </fieldset>
      {contractor && <div className="application-terms"><h3>What this means</h3><ul>
        <li>You work for yourself, not as a Skycar employee.</li>
        <li>You choose which jobs to quote on and set your own prices.</li>
        <li>You can take work from anyone else, any time.</li>
        <li>You need your own ABN, tools and public liability insurance.</li>
        <li>Skycar can’t promise jobs or income.</li>
      </ul><p className="technician-note">There’s no joining fee. The membership above is the same for every technician.</p></div>}
    </section>}
    {showForm && kind && <form className="technician-panel" onSubmit={submit} onChange={clearFieldError} noValidate key={application?.revision ?? 0}>
      <h2>{application ? 'Update your details' : contractor ? 'Tell us about yourself' : 'Tell us about your business'}</h2>
      <p>Applying as {own.email}</p>
      <h3 id="photo-title">Your photo</h3><p>{PHOTO_ADVICE}</p><p className="technician-note">{PHOTO_USE}</p>
      <PhotoPicker file={photo} saved={savedPhoto} disabled={busy} invalid={fields.photo} onChange={file => { setPhoto(file); setFields(({ photo: _fixed, ...rest }) => rest); }}/>
      <label>Your full name<input {...field('contact_name')} autoComplete="name" defaultValue={application?.contact_name} />{note('contact_name')}</label>
      {contractor && publicName && <p className="technician-note">Customers will see you as <strong>{publicName}</strong></p>}
      <label>Mobile number<input {...field('phone')} type="tel" autoComplete="tel" value={phone ?? application?.phone ?? ''} onChange={event => setPhone(event.target.value)} />{note('phone')}</label>
      {phoneState && phoneState.mode !== 'off' && <><PhoneCode state={phoneState} phone={phone ?? application?.phone ?? ''} onState={next => { setPhoneState(next); setFields(({ phone: _fixed, ...rest }) => rest); }}/><PhoneWaiting state={phoneState}/></>}
      {!contractor && <label>Business name<input {...field('business_name')} autoComplete="organization" defaultValue={application?.applicant_kind === 'contractor' ? '' : application?.business_name} />{note('business_name')}</label>}
      <label>{contractor ? 'ABN, in your own name' : 'ABN'}<input {...field('abn')} inputMode="numeric" defaultValue={application?.abn} />{note('abn')}</label>
      <label>What you do<textarea {...field('description')} rows={4} maxLength={1000} placeholder="For example: mobile scratch and bumper repair, 12 years’ experience" defaultValue={application?.description} />{note('description')}</label>
      <fieldset disabled={busy} aria-describedby={fields.services ? 'services-error' : undefined}><legend>Services you offer</legend>
        {(['repair', 'cleaning'] as const).map(service => <label className="technician-check" key={service}><input type="checkbox" name="services" value={service} defaultChecked={application?.services.includes(service)} /> {service === 'repair' ? 'Scratch and dent repair' : 'Cleaning and detailing'}</label>)}
        {note('services')}</fieldset>
      <label>Postcodes you’ll travel to<textarea {...field('postcodes')} rows={2} placeholder="5000, 5006, 5067" defaultValue={application?.postcodes.join(', ')} />{note('postcodes')}</label>
      <h3>Public liability insurance</h3>
      <label>Insurance company<input {...field('insurer')} defaultValue={application?.insurer} />{note('insurer')}</label>
      <label>Policy number<input {...field('insurance_policy_number')} defaultValue={application?.insurance_policy_number} />{note('insurance_policy_number')}</label>
      <label>Insured until<input {...field('insurance_valid_until')} type="date" defaultValue={application?.insurance_valid_until} />{note('insurance_valid_until')}</label>
      <p className="technician-note">Skycar uses these details to check your application, and will ask to see your photo ID. We don’t keep a copy of it. {contractor ? 'Customers see your first name, the first letter of your last name and what you do on your quotes.' : 'Customers see your business name and description on your quotes.'} Once they’ve booked and paid, your Skycar ID card also shows your {contractor ? 'full name' : 'name'}, photo, ABN, insurance company and when your insurance runs out. See our <Link href="/privacy">privacy policy</Link> and <Link href="/terms">terms</Link>.</p>
      <button type="submit" className="application-submit" disabled={busy}>{busy ? 'Sending…' : 'Send application'}</button>
    </form>}
  </main>;
}
