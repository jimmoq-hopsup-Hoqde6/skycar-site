"use client";
// The pages behind Settings on the technician's Profile: their details, password and deleting the account (D-061).
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { CHECKED_LABELS, DELETE_WORD, readSettingsCommand, SettingsInputError, stillOpen } from '@/domain/technician/settings.mjs';
import { contractorPublicName } from '@/domain/technician/application.mjs';
import { api } from '@/features/care/journey/types';
import { TechnicianNav } from './nav';
import { day } from './membership';
import { ProfilePhotoPanel } from './profile-photo';
import { loadSettings, problemOf, ProblemNotice, sendSettings, type Own, type Problem } from './profile';
import './inbox.css';
import './application.css';
import './profile.css';

type Errors = Record<string, string>;
const errorsOf = (caught: unknown): Errors => caught instanceof SettingsInputError ? caught.fieldErrors : {};

function useSettings() {
  const [mine, setMine] = useState<Own | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const load = useCallback(async () => {
    setProblem(null);
    try { setMine(await loadSettings()); } catch (caught) { setMine(null); setProblem(problemOf(caught)); }
  }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  return { mine, setMine, problem, load };
}

function Shell({ title, intro, page, problem, load, ready, children }: { title: string; intro?: string; page: string; problem: Problem | null; load: () => void; ready: boolean; children: React.ReactNode }) {
  return <main className="technician-shell">
    <TechnicianNav/>
    <p><Link className="quick-more" href="/technician/profile">← Your profile</Link></p>
    <header><h1>{title}</h1>{intro && <p>{intro}</p>}</header>
    {problem && <ProblemNotice problem={problem} page={page} again={load}/>}
    {!ready && !problem && <p role="status">Loading…</p>}
    {ready && children}
  </main>;
}

function Field({ name, label, value, errors, multiline, hint, ...rest }: { name: string; label: string; value?: string; errors: Errors; multiline?: boolean; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const shared = { name, defaultValue: value, required: true, 'aria-invalid': errors[name] ? true as const : undefined, 'aria-describedby': errors[name] ? `${name}-error` : undefined };
  return <label>{label}{multiline ? <textarea {...shared} rows={5} maxLength={1000}/> : <input {...shared} {...rest}/>}
    {hint && <small className="technician-note">{hint}</small>}{errors[name] && <span className="application-error" id={`${name}-error`}>{errors[name]}</span>}</label>;
}

export function TechnicianDetails() {
  const { mine, setMine, problem, load } = useSettings();
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [failed, setFailed] = useState('');
  const [notice, setNotice] = useState('');
  const settings = mine?.settings, applied = settings?.application ?? null, change = settings?.change ?? null;
  const contractor = applied?.kind === 'contractor';

  async function send(body: Record<string, unknown>, done: string) {
    if (busy || !mine) return;
    setErrors({}); setFailed(''); setNotice('');
    let command;
    try { command = readSettingsCommand(body); }
    catch (caught) { setErrors(errorsOf(caught)); setFailed(caught instanceof Error ? caught.message : 'Check the details.'); return; }
    setBusy(true);
    try { setMine(await sendSettings(mine.account, command)); setNotice(done); }
    catch (caught) { setFailed(problemOf(caught).message); }
    finally { setBusy(false); }
  }
  const values = (form: HTMLFormElement) => Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, String(value)]));
  /** What is in use now, or what was sent and is still open. */
  const shown = (key: string) => change?.details[key] ?? (key === 'business_name' ? settings?.business_name : key === 'insurance_valid_until' ? settings?.insurance_valid_until : applied?.[key as 'abn']) ?? '';
  const message = <>{failed && <p role="alert" className="application-error">{failed}</p>}{notice && <p role="status"><strong>{notice}</strong></p>}</>;
  const [part, setPart] = useState<'save' | 'send'>('save');

  return <Shell title="Update my profile" page="/technician/profile/details" problem={problem} load={() => void load()} ready={!!settings}>
    {settings && <>
      <ProfilePhotoPanel/>
      <section className="technician-panel" aria-labelledby="about-title"><h2 id="about-title">About you</h2>
        <form noValidate onSubmit={event => { event.preventDefault(); setPart('save'); const given = values(event.currentTarget); void send({ action: 'save', description: given.description, phone: applied ? given.phone : null }, 'Saved.'); }}>
          <Field name="description" label="What customers read about you" value={settings.description} errors={errors} multiline/>
          {applied && <Field name="phone" label="Your phone number" type="tel" autoComplete="tel" value={applied.phone} errors={errors} hint="For Skycar only. Customers don’t see it here."/>}
          {settings.email && <p className="technician-note">You sign in with {settings.email}. To change your email, contact Skycar.</p>}
          {part === 'save' && message}
          <button type="submit" disabled={busy}>{busy && part === 'save' ? 'Saving…' : 'Save'}</button>
        </form></section>

      <section className="technician-panel" aria-labelledby="business-title"><h2 id="business-title">Business and insurance</h2>
        {change?.status === 'pending' && <div role="status"><p><strong>Skycar is checking your change.</strong> Until then, customers see your details as they were.</p>
          <dl className="profile-current">{Object.entries(CHECKED_LABELS).filter(([key]) => change.details[key] !== undefined && !(contractor && key === 'business_name')).map(([key, label]) => <div key={key} style={{ display: 'contents' }}><dt>{label}</dt><dd>{key === 'insurance_valid_until' ? day(change.details[key]) : change.details[key]}</dd></div>)}</dl></div>}
        {change?.status === 'declined' && <p className="profile-stopped"><strong>We couldn’t accept your last change.</strong> {change.note}</p>}
        {/* Starts again, closed, once something was sent. */}
        <details key={`${change?.submitted_at}:${settings.business_name}:${settings.insurance_valid_until}`} open={change?.status === 'declined' || settings.stopped_by.includes('insurance')}><summary>{change?.status === 'pending' ? 'Send something different' : 'Change my business or insurance'}</summary>
          <p>Skycar checks these before they change, so customers can trust them. We may ask for your new insurance certificate.</p>
          <form noValidate onSubmit={event => {
            event.preventDefault(); setPart('send'); void send({ action: 'send', kind: applied?.kind ?? null, details: values(event.currentTarget) }, 'Sent. We’ll check it and show the answer here.'); }}>
            {applied && <Field name="contact_name" label="Full name" autoComplete="name" value={shown('contact_name')} errors={errors} hint={contractor ? `Customers see your first name and initial, like “${contractorPublicName(applied.contact_name)}”.` : undefined}/>}
            {!contractor && <Field name="business_name" label="Business name" autoComplete="organization" value={shown('business_name')} errors={errors}/>}
            {applied && <><Field name="abn" label="ABN" inputMode="numeric" value={shown('abn')} errors={errors}/>
              <Field name="insurer" label="Insurance company" value={shown('insurer')} errors={errors}/>
              <Field name="insurance_policy_number" label="Policy number" value={shown('insurance_policy_number')} errors={errors}/></>}
            <Field name="insurance_valid_until" label="Insured until" type="date" value={shown('insurance_valid_until')} errors={errors}/>
            {part === 'send' && failed && message}
            <button type="submit" disabled={busy}>{busy && part === 'send' ? 'Sending…' : 'Send to Skycar'}</button>
          </form></details>
        {part === 'send' && !failed && message}
      </section>
    </>}
  </Shell>;
}

const accountCall = (account: string, body: unknown) => api('/api/v1/technician/account', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': account }, body: JSON.stringify(body) });

export function TechnicianPassword() {
  const { mine, problem, load } = useSettings();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [done, setDone] = useState(false);
  async function change(form: HTMLFormElement) {
    if (busy || !mine) return;
    const given = new FormData(form);
    setBusy(true); setFailed(''); setDone(false);
    try { await accountCall(mine.account, { action: 'password', current: String(given.get('current')), password: String(given.get('password')) }); setDone(true); form.reset(); }
    catch (caught) { setFailed(problemOf(caught).message); }
    finally { setBusy(false); }
  }
  const type = visible ? 'text' : 'password';
  return <Shell title="Change password" page="/technician/profile/password" problem={problem} load={() => void load()} ready={!!mine}>
    <section className="technician-panel">
      {done && <p role="status"><strong>Your password is changed.</strong> Any other phone or computer is signed out.</p>}
      <form onSubmit={event => { event.preventDefault(); void change(event.currentTarget); }}>
        {/* Lets the phone's password manager save the new password with the right account. */}
        <input type="hidden" name="username" autoComplete="username" value={mine?.settings.email ?? ''} readOnly/>
        <label>Current password<input name="current" type={type} autoComplete="current-password" required maxLength={1024}/></label>
        <label>New password<input name="password" type={type} autoComplete="new-password" required minLength={10} maxLength={72} aria-describedby="new-password-hint"/></label>
        <p className="technician-note" id="new-password-hint">At least 10 characters. A few random words work well.</p>
        <label className="technician-check"><input type="checkbox" checked={visible} onChange={event => setVisible(event.currentTarget.checked)}/> Show passwords</label>
        {failed && <p role="alert" className="application-error">{failed}</p>}
        <button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
      </form>
      <p><Link href="/auth/forgot-password?next=%2Ftechnician%2Fprofile">I don’t know my current password</Link></p>
    </section>
  </Shell>;
}

export function DeleteTechnicianAccount() {
  const { mine, problem, load } = useSettings();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [gone, setGone] = useState(false);
  const open = mine ? stillOpen(mine.settings.open, day) : [];
  async function remove(form: HTMLFormElement) {
    if (busy || !mine) return;
    const given = new FormData(form);
    setBusy(true); setFailed('');
    try { await accountCall(mine.account, { action: 'delete', current: String(given.get('current')), confirm: String(given.get('confirm')).trim().toUpperCase() }); setGone(true); }
    catch (caught) {
      const { status, message } = problemOf(caught);
      // Something was booked or finished in the meantime: show the new list.
      if (status === 409) await load();
      setFailed(message);
    }
    finally { setBusy(false); }
  }
  if (gone) return <main className="technician-shell"><header><h1>Your account is deleted</h1><p>You’re signed out. Thank you for working with Skycar.</p></header><p><Link href="/">Go to the Skycar home page</Link></p></main>;
  return <Shell title="Delete my account" page="/technician/profile/delete" problem={problem} load={() => void load()} ready={!!mine}>
    {mine && open.length > 0 && <section className="technician-panel" aria-labelledby="open-title"><h2 id="open-title">A few things to finish first</h2>
      <p>You can delete your account once these are done:</p><ul>{open.map(item => <li key={item}>{item}</li>)}</ul>
      {!mine.settings.hidden_since && <p>Want no new jobs until then? <Link href="/technician/profile">Switch off “Visible for new jobs”</Link>.</p>}</section>}
    {mine && open.length === 0 && <section className="technician-panel">
      {!mine.settings.hidden_since && <p>Only need a break? <Link href="/technician/profile">Switch off “Visible for new jobs”</Link> instead, and come back whenever you like.</p>}
      <h2>This can’t be undone</h2>
      <p><strong>Deleted:</strong> your sign-in, photo, phone number, description, hours you blocked, location, prices and membership. Prices customers haven’t chosen yet are taken back.</p>
      <p><strong>Kept:</strong> records of the jobs you’ve done, with your name, ABN, insurance, payments, reviews and messages. Tax law and your past customers need them.</p>
      <p className="technician-note">Your Stripe account is yours and stays with Stripe. Money that is already there still goes to your bank.</p>
      <form onSubmit={event => { event.preventDefault(); void remove(event.currentTarget); }}>
        <label>Your password<input name="current" type="password" autoComplete="current-password" required maxLength={1024}/></label>
        <label>Type {DELETE_WORD} to confirm<input name="confirm" autoComplete="off" autoCapitalize="characters" required pattern="\s*[Dd][Ee][Ll][Ee][Tt][Ee]\s*" title={`Type ${DELETE_WORD}`}/></label>
        {failed && <p role="alert" className="application-error">{failed}</p>}
        <button type="submit" className="profile-delete" disabled={busy}>{busy ? 'Deleting…' : 'Delete my account'}</button>
      </form></section>}
  </Shell>;
}
