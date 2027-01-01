"use client";
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { readRulesAgreement, readRulesAgreements, TECHNICIAN_RULES } from '@/domain/technician/rules.mjs';
import { api, JourneyApiError } from '@/features/care/journey/types';
import { applicationApi } from './application-api';
import { TechnicianNav } from './nav';
import './inbox.css';
import './membership.css';
import './rules.css';

const PATH = '/api/v1/technician/rules';
const day = (value: string) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Adelaide', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value));

/** One rule as the technician reads it. `plain` leaves out the card around it, for inside a form. */
export function Rule({ id, plain = false }: { id: 'payment' | 'conduct'; plain?: boolean }) {
  const rule = TECHNICIAN_RULES.rules.find(item => item.id === id)!;
  const Title = plain ? 'h3' : 'h2';
  return <section className={plain ? 'rule' : 'technician-panel rule'} aria-labelledby={`${id}-rule-title`}>
    <Title id={`${id}-rule-title`}>{rule.title}</Title>
    <p>{rule.intro}</p>
    {!!rule.never.length && <ul>{rule.never.map(item => <li key={item}>{item}</li>)}</ul>}
    <div className="rule-result"><p><strong>{rule.broken}</strong></p><ul>{rule.results.map(item => <li key={item}>{item}</li>)}</ul></div>
    <p>{rule.end}</p>
  </section>;
}

export function AgreeBox(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <label className="technician-check rule-agree"><input type="checkbox" name="rules" {...props} /> {TECHNICIAN_RULES.agree}</label>;
}

/** Both rules, and the place where a technician who joined before them agrees. */
export function TechnicianRulesPage() {
  const [saved, setSaved] = useState<{ agreed_at: string | null; account: string } | null>(null);
  const [error, setError] = useState('');
  const [signIn, setSignIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const call = useCallback(async (init?: RequestInit) => {
    try {
      const { data, account } = await api(PATH, init);
      if (!account) throw new Error('Your technician account could not be verified.');
      setSaved({ ...readRulesAgreement(data), account }); setError(''); setSignIn(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Skycar’s rules could not be loaded.');
      if (caught instanceof JourneyApiError && [401, 403].includes(caught.status)) { setSaved(null); setSignIn(true); }
    }
  }, []);
  useEffect(() => { queueMicrotask(() => void call()); }, [call]);
  async function agree(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !saved) return;
    setBusy(true);
    await call({ method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': saved.account }, body: JSON.stringify({ version: TECHNICIAN_RULES.version }) });
    setBusy(false);
  }

  return <main className="technician-shell">
    <TechnicianNav />
    <header><p className="technician-eyebrow">WORKING WITH SKYCAR</p><h1>Our rules</h1><p>They protect customers, and they’re the same for every technician.</p></header>
    <Rule id="conduct" /><Rule id="payment" />
    {error && <section className="technician-error" role="alert"><p>{error}</p>{signIn ? <Link href="/auth/sign-in?next=%2Ftechnician%2Frules">Sign in as a technician</Link> : !saved && <button type="button" onClick={() => void call()}>Try again</button>}</section>}
    {saved && (saved.agreed_at
      ? <section className="technician-panel" role="status"><h2>You’ve agreed to these rules</h2><p>You agreed on {day(saved.agreed_at)}. If they change, we’ll ask you again.</p><Link href="/technician/jobs">Go to my jobs</Link></section>
      : <form className="technician-panel" onSubmit={agree}><h2>Please agree to these rules</h2><fieldset disabled={busy}><AgreeBox required /><button type="submit">{busy ? 'Saving…' : 'I agree'}</button></fieldset></form>)}
  </main>;
}

/** On the job inbox until they agree. Silent when it can't load: jobs never wait for it. */
export function RulesNotice({ account }: { account: string }) {
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void api(PATH, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted && result.account === account) setMissing(readRulesAgreement(result.data).agreed_at === null); })
      .catch(() => { /* the inbox works without it */ });
    return () => controller.abort();
  }, [account]);
  if (!missing) return null;
  return <section className="technician-panel"><h2>Please agree to our rules</h2><p>We’ve written down how technicians treat customers and take payments. It takes a minute to read.</p><Link href="/technician/rules">Read and agree</Link></section>;
}

/** Staff see who has agreed. */
export function RulesReview() {
  const [list, setList] = useState<ReturnType<typeof readRulesAgreements> | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    void applicationApi('/api/v1/operations/technician-rules')
      .then(data => { if (current) setList(readRulesAgreements((data as { technicians?: unknown } | null)?.technicians)); })
      .catch(caught => { if (current) setError(caught instanceof Error ? caught.message : 'The list could not be loaded.'); });
    return () => { current = false; };
  }, []);
  if (!list && !error) return null;
  return <section className="technician-panel" aria-labelledby="rules-review-title">
    <h2 id="rules-review-title">Technician rules</h2>
    <p>New technicians agree when they apply. Everyone else is asked on their job page, and still gets jobs until they do.</p>
    {error && <p role="alert">{error}</p>}
    {list && (list.length ? <ul className="membership-list">{list.map(item => <li key={item.expert_id}><div><strong>{item.business_name}</strong>
      <p>{item.agreed_at ? `Agreed on ${day(item.agreed_at)}.` : 'Hasn’t agreed yet.'}</p></div></li>)}</ul> : <p>No technicians yet.</p>)}
  </section>;
}
