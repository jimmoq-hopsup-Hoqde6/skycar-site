"use client";
// Confirming a mobile number with a code: while applying, and on the technician's Profile (D-062, docs/TECHNICIAN_PHONES.md).
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { MOBILE_HINT, mobileNumber, readPhoneState, showMobile, type PhoneState } from '@/domain/technician/phone.mjs';
import { applicationApi } from './application-api';

const PATH = '/api/v1/technician/phone';
export const loadPhone = async () => readPhoneState(await applicationApi(PATH));
/** Counts as confirmed while applying: the code was right, also when staff still have to sort out who has the number. */
export const phoneReady = (state: PhoneState, phone: string) => {
  const number = mobileNumber(phone);
  return state.mode === 'off' || (!!number && ((state.checked && state.number === number) || (state.request?.status === 'pending' && state.request.phone === number)));
};

/** The buttons under a mobile number field. It sits inside other forms, so nothing here is a form itself. */
export function PhoneCode({ state, phone, onState }: { state: PhoneState; phone: string; onState: (state: PhoneState) => void }) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [practice, setPractice] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const number = mobileNumber(phone);
  async function call(body: object, done: (answer: unknown) => void) {
    if (busy) return;
    if (!number) { setFailed(MOBILE_HINT); return; }
    setBusy(true); setFailed('');
    try { done(await applicationApi(PATH, { ...body, phone: number })); }
    catch (caught) { setFailed(caught instanceof Error ? caught.message : 'Please try again.'); }
    setBusy(false);
  }
  const send = () => call({ action: 'send' }, answer => { const shown = (answer as { practice_code?: unknown } | null)?.practice_code; setPractice(typeof shown === 'string' ? shown : ''); setCode(''); setSentTo(number); });
  const confirm = () => call({ action: 'confirm', code }, answer => { setSentTo(null); setCode(''); setPractice(''); onState(readPhoneState(answer)); });
  if (phoneReady(state, phone)) return state.request ? null : <p className="phone-confirmed" role="status">✓ Number confirmed</p>;
  const waiting = sentTo !== null && sentTo === number;
  return <div className="phone-check">
    {waiting && <>
      {practice ? <p className="technician-note" role="status">Practice only, no text was sent. Your code is <strong>{practice}</strong></p> : <p role="status">We’ve texted a code to {showMobile(sentTo)}.</p>}
      <label>6-digit code<input value={code} onChange={event => setCode(event.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={7} disabled={busy}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void confirm(); } }}/></label>
      <button type="button" onClick={() => void confirm()} disabled={busy}>{busy ? 'Checking…' : 'Confirm number'}</button>
    </>}
    {failed && <p role="alert" className="application-error">{failed}</p>}
    <button type="button" className={waiting ? 'application-secondary' : undefined} onClick={() => void send()} disabled={busy}>{waiting ? 'Send a new code' : busy ? 'Sending…' : 'Text me a code'}</button>
  </div>;
}

/** What Skycar staff still have to sort out. Said the same way for everyone. */
export function PhoneWaiting({ state }: { state: PhoneState }) {
  if (state.request?.status === 'pending') return <p role="status"><strong>{showMobile(state.request.phone)} is waiting for Skycar.</strong> {state.request.proven ? 'Another account uses this number. We’ll contact you to sort it out.' : 'We’ll call you on it before it changes.'}</p>;
  if (state.request?.status === 'declined') return <p className="profile-stopped"><strong>We couldn’t change your number.</strong> {state.request.note}</p>;
  return null;
}

export function MobileNumberPanel() {
  const [state, setState] = useState<PhoneState | null>(null);
  const [phone, setPhone] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const load = useCallback(async () => { setFailed(''); try { setState(await loadPhone()); } catch (caught) { setFailed(caught instanceof Error ? caught.message : 'Please try again.'); } }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);
  const accept = (next: PhoneState) => { setState(next); setOpen(false); setPhone(''); };
  async function ask() {
    if (busy) return;
    if (!mobileNumber(phone)) { setFailed(MOBILE_HINT); return; }
    setBusy(true); setFailed('');
    try { accept(readPhoneState(await applicationApi(PATH, { action: 'ask', phone }))); } catch (caught) { setFailed(caught instanceof Error ? caught.message : 'Please try again.'); }
    setBusy(false);
  }
  return <section className="technician-panel" id="mobile" aria-labelledby="mobile-title"><h2 id="mobile-title">Your mobile number</h2>
    {!state ? failed ? <><p role="alert" className="application-error">{failed}</p><button type="button" onClick={() => void load()}>Try again</button></> : <p role="status">Loading…</p> : <>
      {state.number ? <p className="phone-number"><strong>{showMobile(state.number)}</strong>{state.checked && ' ✓ confirmed'}</p> : <p>We don’t have a confirmed mobile number for you yet.</p>}
      <p className="technician-note">For Skycar only{state.mode !== 'off' && ', and for the code when you sign in'}. Each number can have one technician account.</p>
      <PhoneWaiting state={state}/>
      {state.mode !== 'off' && state.number && !state.checked && !open && <PhoneCode state={state} phone={state.number} onState={accept}/>}
      {open || !state.number ? <>
        <label>{state.number ? 'New mobile number' : 'Mobile number'}<input type="tel" autoComplete="tel" maxLength={20} value={phone} disabled={busy} onChange={event => { setPhone(event.target.value); setFailed(''); }}/></label>
        {state.mode === 'off' ? <>{failed && <p role="alert" className="application-error">{failed}</p>}<button type="button" onClick={() => void ask()} disabled={busy}>{busy ? 'Sending…' : 'Send to Skycar'}</button></>
          : <PhoneCode state={state} phone={phone} onState={accept}/>}
      </> : <button type="button" className="application-secondary" onClick={() => setOpen(true)}>Change my number</button>}
    </>}
  </section>;
}

/** On the Profile page, only for a technician without a confirmed number. */
export function PhoneNotice() {
  const [needed, setNeeded] = useState(false);
  useEffect(() => {
    let gone = false;
    void loadPhone().then(state => { if (!gone) setNeeded(state.mode !== 'off' && !state.checked && state.request?.status !== 'pending'); }).catch(() => { /* the profile works without it */ });
    return () => { gone = true; };
  }, []);
  return needed && <p className="profile-stopped"><strong>Confirm your mobile number.</strong> We’ll text you a code. <Link href="/technician/profile/details#mobile">Confirm it now</Link></p>;
}
