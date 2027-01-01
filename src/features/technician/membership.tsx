"use client";
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, JourneyApiError, money } from '@/features/care/journey/types';
import { readMembership, trialEndingSoon, trialProgress } from '@/domain/technician/membership.mjs';
import { TechnicianNav } from './nav';
import './inbox.css';
import { Rule } from './rules';
import './membership.css';

type Membership = ReturnType<typeof readMembership>;
type Results = Membership['results'];
type Action = 'stay' | 'stop';

const PATH = '/api/v1/technician/membership';
const dayFormat = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Adelaide' });
export const day = (value: string | null) => value ? dayFormat.format(new Date(value)) : '';
export const dollars = (cents: number) => money(cents).replace(/\.00$/, '');
export const perMonth = (cents: number) => `${dollars(cents)} a month`;

function ResultTiles({ results }: { results: Results }) {
  return <dl className="membership-results">
    <div><dt>Jobs sent to you</dt><dd>{results.jobs_sent}</dd></div>
    <div><dt>Jobs you quoted</dt><dd>{results.jobs_quoted}</dd></div>
    <div><dt>Jobs you won</dt><dd>{results.jobs_won}</dd></div>
    <div><dt>Worth to you, before GST</dt><dd>{dollars(results.value_cents)}</dd></div>
  </dl>;
}

const HELP = [
  ['We find the customers', 'Jobs that match your work and your area come to you.'],
  ['You see the job before you price it', 'The customer sends photos and tells us what’s wrong. You set your own price.'],
  ['We collect the money', 'The customer pays before you start. Skycar holds it and pays you once the job is finished.'],
];

export function TechnicianMembership() {
  const [saved, setSaved] = useState<Membership | null>(null);
  const [account, setAccount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [signIn, setSignIn] = useState(false);
  const [notice, setNotice] = useState('');
  const reads = useRef(0);

  const fail = useCallback((caught: unknown) => {
    setError(caught instanceof Error ? caught.message : 'Your membership could not be loaded.');
    if (caught instanceof JourneyApiError && [401, 403].includes(caught.status)) { setSaved(null); setNotice(''); setSignIn(true); }
  }, []);
  const accept = useCallback((result: { account: string | null; data: unknown }) => {
    if (!result.account) throw new Error('Your technician account could not be verified.');
    setSaved(readMembership(result.data)); setAccount(result.account); setSignIn(false);
  }, []);
  const load = useCallback(async () => {
    const read = ++reads.current;
    try { const result = await api(PATH); if (read === reads.current) { accept(result); setError(''); } }
    catch (caught) { if (read === reads.current) fail(caught); }
  }, [accept, fail]);
  useEffect(() => {
    const refresh = () => void load();
    queueMicrotask(refresh);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [load]);

  async function change(action: Action, done: string) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      accept(await api(PATH, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': account }, body: JSON.stringify({ action }) }));
      reads.current++; // a read that started earlier must not replace this answer
      setNotice(done);
    } catch (caught) {
      await load(); // show what is really saved, then why it didn't work
      fail(caught);
    } finally { setBusy(false); }
  }

  const price = saved ? perMonth(saved.price_cents) : '';
  const until = saved ? day(saved.trial_until) : '';
  const progress = saved ? trialProgress(saved) : null;
  const inTrial = saved?.state === 'trial' || saved?.state === 'staying';
  const stopped = saved?.state === 'finished' && saved.required;
  const stay = (label: string, done: string) => <button type="button" className="membership-primary" disabled={busy} onClick={() => void change('stay', done)}>{label}</button>;

  const standing = saved && progress && <section className="technician-panel" aria-labelledby="membership-standing-title">
    <h2 id="membership-standing-title">{inTrial ? 'Your 6-month trial' : saved.state === 'member' ? 'Your membership' : stopped ? 'New jobs have stopped' : 'Your trial has ended'}</h2>
    {inTrial && <>
      <progress aria-label="How much of your trial has passed" max={100} value={progress.percent} />
      <p><strong>{progress.daysLeft === 1 ? '1 day left' : `${progress.daysLeft} days left`}</strong>, until {until}. There’s nothing to pay before then.</p>
    </>}
    {saved.state === 'trial' && <>
      <p>After that, you need the membership to keep receiving jobs. It’s {price}, and you can stop at any time.</p>
      {saved.required
        ? <>{stay(`Stay for ${price}`, 'You’re staying. Your jobs will keep coming after the trial.')}<p className="technician-note">If you don’t stay, new jobs stop when your trial ends.</p></>
        : <p className="technician-note">There’s nothing to do yet. We’ll ask you here before your trial ends.</p>}
    </>}
    {saved.state === 'staying' && <>
      <p>You’ve chosen to stay after that for {price}, so your jobs will keep coming. You can change your mind at any time.</p>
      <button type="button" disabled={busy} onClick={() => void change('stop', 'Your membership will end with your trial.')}>Don’t stay after the trial</button>
    </>}
    {saved.state === 'member' && <>
      <p>It’s {price}, and it keeps your jobs coming. You can stop at any time.</p>
      <details><summary>Stop my membership</summary><p>New jobs stop straight away. You can finish the jobs you’ve already booked, and you’ll still be paid for them.</p>
        <button type="button" disabled={busy} onClick={() => void change('stop', 'Your membership has ended.')}>Stop today</button></details>
    </>}
    {saved.state === 'finished' && (stopped
      ? <><p>Your trial ended on {until}. Join for {price} and new jobs start coming again. You can stop at any time.</p>{stay(`Join for ${price}`, 'You’re a member. New jobs will come to you again.')}</>
      : <p>It ended on {until}. Skycar can’t take membership payments yet, so your jobs keep coming and there’s nothing to pay. We’ll tell you here before that changes.</p>)}
  </section>;

  return <main className="technician-shell membership-page">
    <TechnicianNav current="/technician/membership" />
    <header><p className="technician-eyebrow">SKYCAR MEMBERSHIP</p><h1>You focus on the job.{" "}<br />We take care of the rest.</h1></header>
    {error && <section className="technician-error" role="alert"><p>{error}</p>{signIn ? <Link href="/auth/sign-in?next=%2Ftechnician%2Fmembership">Sign in as a technician</Link> : !saved && <button type="button" onClick={() => void load()}>Try again</button>}</section>}
    {notice && <section className="technician-panel" role="status"><p>{notice}</p></section>}
    {!saved && !error && <p role="status">Loading your membership…</p>}
    {saved && <>
      {stopped && standing}
      <section className="technician-panel" aria-labelledby="membership-help-title">
        <h2 id="membership-help-title">What we take care of</h2>
        <ol className="membership-steps">{HELP.map(([title, detail]) => <li key={title}><strong>{title}</strong><p>{detail}</p></li>)}</ol>
      </section>
      <Rule id="payment" />
      <section className="technician-panel" aria-labelledby="membership-results-title">
        <h2 id="membership-results-title">What Skycar has brought you</h2>
        <ResultTiles results={saved.results} />
        <p className="technician-note">A job counts as won once its booking is confirmed. Cancelled and refunded jobs aren’t counted.</p>
      </section>
      {!stopped && standing}
      <section className="technician-panel" aria-labelledby="membership-know-title">
        <h2 id="membership-know-title">Good to know</h2>
        <dl className="membership-facts">
          <div><dt>If you stop</dt><dd>You get no new jobs. You can finish the ones you’ve already booked, and you’ll still be paid for them.</dd></div>
          <div><dt>Where your quotes appear</dt><dd>Customers see the best-rated technicians nearby first. Good work moves you up, and nobody can pay for a better place.</dd></div>
          <div><dt>Paying</dt><dd>{saved.required ? 'You' : 'Skycar can’t take membership payments yet, so nothing is charged and your jobs keep coming. You'}’ll be told how to pay, and whether the price includes GST, before any payment is taken.</dd></div>
          <div><dt>Our rules</dt><dd>How technicians treat customers and take payments. <Link href="/technician/rules">Read the rules</Link></dd></div>
        </dl>
      </section>
    </>}
  </main>;
}

/** On the job inbox: a warning in the last 60 days, and what to do once jobs have stopped. Silent when it can't load. */
export function MembershipNotice({ account }: { account: string }) {
  const [saved, setSaved] = useState<Membership | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void api(PATH, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted && result.account === account) setSaved(readMembership(result.data)); })
      .catch(() => { /* the inbox works without it */ });
    return () => controller.abort();
  }, [account]);
  if (saved?.required && saved.state === 'finished') return <section className="technician-panel"><h2>New jobs have stopped</h2><p>Your trial ended on {day(saved.trial_until)}. Join for {perMonth(saved.price_cents)} to get jobs again. The jobs you’ve already booked carry on.</p><Link href="/technician/membership">See my membership</Link></section>;
  if (saved && trialEndingSoon(saved)) return <section className="technician-panel"><h2>Your trial ends on {day(saved.trial_until)}</h2><p>To keep receiving jobs after that, stay for {perMonth(saved.price_cents)}.</p><Link href="/technician/membership">See my membership</Link></section>;
  return null;
}
