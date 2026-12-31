"use client";
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, JourneyApiError, money } from '@/features/care/journey/types';
import { freeMonthsUsed, membershipEndingSoon, readMembership, trialProgress } from '@/domain/technician/membership.mjs';
import { TechnicianNav } from './nav';
import './inbox.css';
import './membership.css';

type Membership = ReturnType<typeof readMembership>;
type Results = Membership['results'];
type Action = 'ask' | 'ask_paid' | 'keep' | 'stop' | 'leave';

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

/** What a customer's list of quotes looks like, so a technician sees what being a member changes. */
function CustomerListExample({ member }: { member: boolean }) {
  return <figure className="membership-example">
    <figcaption>{member ? 'How customers see you' : 'How customers would see you'}</figcaption>
    <p className="membership-example-title">Preferred technicians</p>
    <ul><li className="membership-example-you"><strong>You</strong><span>Your quote</span></li><li><strong>Another member</strong><span>Their quote</span></li></ul>
    <p className="membership-example-rest"><span>Further technicians</span><span>Closed until tapped</span></p>
  </figure>;
}

function Benefits({ member }: { member: boolean }) {
  return <section className="technician-panel" aria-labelledby="membership-benefits-title">
    <h2 id="membership-benefits-title">What {member ? 'you get' : 'you’d get'} as a member</h2>
    <div className="membership-benefits">
      <ul>
        <li><strong>Your quote is seen first</strong><p>It sits at the top of the customer’s list, in the first three. If more than three members quote, the lowest prices take those places.</p></li>
        <li><strong>You stand out from the rest</strong><p>Customers see you under “Preferred technicians”. Everyone else is in a closed list they have to open.</p></li>
        <li><strong>You see what it’s worth</strong><p>This page counts the jobs you win as a member and what they pay you.</p></li>
      </ul>
      <CustomerListExample member={member} />
    </div>
  </section>;
}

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

  const price = saved ? perMonth(saved.agreed_price_cents ?? saved.price_cents) : '';
  const used = saved ? freeMonthsUsed(saved) : false;
  const member = saved?.state === 'free' || saved?.state === 'continuing';
  const canAsk = saved && ['none', 'declined', 'ended'].includes(saved.state);
  const trial = saved?.state === 'free' ? trialProgress(saved) : null;
  const since = saved?.member_results;
  const leave = <details><summary>Leave now</summary><p>Your quotes stop being shown first straight away. You still get every job that matches you.</p>
    <button type="button" disabled={busy} onClick={() => void change('leave', 'Your membership has ended.')}>End my membership today</button></details>;

  return <main className="technician-shell membership-page">
    <TechnicianNav current="/technician/membership" />
    <header><p className="technician-eyebrow">PREFERRED TECHNICIANS</p><h1>{member ? 'You’re a preferred technician' : 'Be seen first when customers choose'}</h1>
      <p>{member ? 'Your quotes go to the top of the customer’s list.' : 'Members’ quotes go to the top of the customer’s list.'}</p></header>
    {error && <section className="technician-error" role="alert"><p>{error}</p>{signIn ? <Link href="/auth/sign-in?next=%2Ftechnician%2Fmembership">Sign in as a technician</Link> : !saved && <button type="button" onClick={() => void load()}>Try again</button>}</section>}
    {notice && <section className="technician-panel" role="status"><p>{notice}</p></section>}
    {!saved && !error && <p role="status">Loading your membership…</p>}
    {saved && <>
      {saved.state === 'requested' && <section className="technician-panel">
        <h2>Waiting for Skycar</h2>
        <p>You asked to join on {day(saved.requested_at)}. {saved.agreed_price_cents ? `It costs ${price} from the day Skycar approves it.` : saved.joined_at ? '' : 'Your 6-month trial starts on the day Skycar approves it.'}</p>
        <button type="button" disabled={busy} onClick={() => void change('leave', 'Your request is withdrawn.')}>Withdraw my request</button>
      </section>}

      {!member && <Benefits member={false} />}

      {canAsk && <section className="technician-panel">
        <h2>{saved.state === 'ended' ? 'Your membership has ended' : used ? 'Join again' : 'Try it for 6 months'}</h2>
        {saved.state === 'declined' && <p><strong>Skycar didn’t approve your last request.</strong> Contact Skycar if you’d like to know why.</p>}
        {used
          ? <p>You’ve had your 6-month trial, so coming back costs {price} from the day Skycar approves it. You can stop at any time.</p>
          : saved.joined_at
            ? <p>Your trial runs until {day(saved.free_until)}, so you can come back until then with nothing to pay.</p>
            : <ol className="membership-steps">
              <li><strong>Ask to join</strong><p>Your trial starts on the day Skycar approves you.</p></li>
              <li><strong>Work as a full member for 6 months</strong><p>You get everything above, with nothing to pay.</p></li>
              <li><strong>Decide from your own results</strong><p>Stay for {price} and stop any time, or do nothing and it ends by itself.</p></li>
            </ol>}
        <button type="button" className="membership-primary" disabled={busy} onClick={() => void change(used ? 'ask_paid' : 'ask', 'Skycar has your request.')}>{used ? `Ask to join for ${price}` : saved.joined_at ? 'Ask to come back' : 'Ask for my 6-month trial'}</button>
      </section>}

      <section className="technician-panel" aria-labelledby="membership-results-title">
        <h2 id="membership-results-title">{since ? 'Since you became a member' : 'Your Skycar jobs so far'}</h2>
        <ResultTiles results={since ?? saved.results} />
        {since && <p>In all your time on Skycar: {saved.results.jobs_won} of {saved.results.jobs_sent} jobs won, worth {dollars(saved.results.value_cents)}.</p>}
        <p className="technician-note">A job counts as won once its booking is confirmed. Cancelled and refunded jobs aren’t counted.</p>
      </section>

      {trial && <section className="technician-panel">
        <h2>Your 6-month trial</h2>
        <progress aria-label="How much of your trial has passed" max={100} value={trial.percent} />
        <p><strong>{trial.daysLeft === 1 ? '1 day left' : `${trial.daysLeft} days left`}</strong>, until {day(saved.free_until)}. There’s nothing to pay before then.</p>
        {saved.agreed_price_cents
          ? <><p>You’ve chosen to stay a member after that for {price}. You can change your mind at any time.</p>
            <button type="button" disabled={busy} onClick={() => void change('stop', 'Your membership will end when your trial does.')}>Don’t stay after the trial</button></>
          : <><p>To keep your quotes at the top after that, stay for {price}. You can stop at any time. If you do nothing, your membership ends with the trial.</p>
            <button type="button" className="membership-primary" disabled={busy} onClick={() => void change('keep', 'Your membership will carry on after your trial.')}>Stay for {price}</button></>}
        {leave}
      </section>}

      {saved.state === 'continuing' && <section className="technician-panel">
        <h2>{price}, stop any time</h2>
        <p>Your 6-month trial finished on {day(saved.free_until)}.</p>
        {leave}
      </section>}

      {member && <Benefits member />}

      <section className="technician-panel" aria-labelledby="membership-know-title">
        <h2 id="membership-know-title">Good to know</h2>
        <dl className="membership-facts">
          <div><dt>Your jobs</dt><dd>You’re sent every job that matches you, member or not.</dd></div>
          <div><dt>Payment</dt><dd>Skycar can’t take membership payments yet, so nothing is charged. You’ll be told how to pay, and whether the price includes GST, before any payment is taken.</dd></div>
        </dl>
      </section>
    </>}
  </main>;
}

/** On the job inbox: an invitation to join, or a reminder in the last 30 days. Silent when it can't load. */
export function MembershipNotice({ account }: { account: string }) {
  const [saved, setSaved] = useState<Membership | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void api(PATH, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted && result.account === account) setSaved(readMembership(result.data)); })
      .catch(() => { /* the inbox works without it */ });
    return () => controller.abort();
  }, [account]);
  if (saved && membershipEndingSoon(saved)) return <section className="technician-panel"><h2>Your membership trial ends on {day(saved.free_until)}</h2><p>See the jobs you’ve won since you joined, and choose whether to stay.</p><Link href="/technician/membership">Review my membership</Link></section>;
  if (saved?.state === 'none') return <section className="technician-panel"><h2>Be seen first when customers choose</h2><p>Preferred technicians’ quotes go to the top of the customer’s list. See what it does for you with a 6-month trial.</p><Link href="/technician/membership">See how it works</Link></section>;
  return null;
}
