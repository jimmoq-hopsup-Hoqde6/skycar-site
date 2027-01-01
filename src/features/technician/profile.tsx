"use client";
// The technician's Profile page (D-061, docs/TECHNICIAN_PROFILE.md): their progress and every setting in one place.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppIcon, type AppIconName } from '@/components/app-icon';
import { jobBoard, type Mark } from '@/domain/technician/job-board.mjs';
import { readTechnicianInbox } from '@/domain/technician/inbox.mjs';
import { readSettings, STOPPED_BY, type Settings } from '@/domain/technician/settings.mjs';
import type { readTopProgress } from '@/domain/care/needed.mjs';
import { api, JourneyApiError } from '@/features/care/journey/types';
import { GoalsCard } from '@/features/goals/goals';
import { NewsNotice } from '@/features/news/technician-news';
import { CleaningPricesPanel } from './cleaning-prices';
import { TechnicianFilterSummary } from './filters';
import { FinishedJobs, type BoardJob } from './job-board';
import { LevelCard } from './level';
import { PhoneNotice } from './phone-check';
import { TechnicianNav } from './nav';
import './inbox.css';
import './profile.css';

const PATH = '/api/v1/technician/profile';
export type Own = { account: string; settings: Settings };
function own(result: { account: string | null; data: unknown }): Own {
  if (!result.account) throw new Error('Your technician account could not be verified.');
  return { account: result.account, settings: readSettings(result.data) };
}
export const loadSettings = async (signal?: AbortSignal) => own(await api(PATH, { signal }));
export const sendSettings = async (account: string, body: unknown) => own(await api(PATH, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Skycar-Account': account }, body: JSON.stringify(body) }));
export type Problem = { status: number; message: string };
export const problemOf = (caught: unknown): Problem => ({ status: caught instanceof JourneyApiError ? caught.status : 0, message: caught instanceof Error ? caught.message : 'Please try again.' });

/** What went wrong, with the way on. */
export function ProblemNotice({ problem, page, again }: { problem: Problem; page: string; again?: () => void }) {
  return <section className="technician-error" role="alert"><p>{problem.message}</p>
    {[401, 403].includes(problem.status) ? <Link href={`/auth/sign-in?next=${encodeURIComponent(page)}`}>Sign in as a technician</Link> : again && <button type="button" onClick={again}>Try again</button>}</section>;
}

/** One line in the job inbox, only when something stops new jobs. An expired trial has its own notice there. */
export function StoppedNotice({ account }: { account: string }) {
  const [reason, setReason] = useState<keyof typeof STOPPED_BY | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void loadSettings(controller.signal).then(result => {
      if (!controller.signal.aborted && result.account === account) setReason(result.settings.stopped_by.find(item => item !== 'membership') ?? null);
    }).catch(() => { /* the inbox works without it */ });
    return () => controller.abort();
  }, [account]);
  return reason && <p className="profile-stopped"><strong>You’re not getting new jobs.</strong> {STOPPED_BY[reason].text} <Link href={STOPPED_BY[reason].href}>{STOPPED_BY[reason].link}</Link></p>;
}

function Row({ href, icon, title, children, warn }: { href: string; icon?: AppIconName; title: string; children?: React.ReactNode; warn?: boolean }) {
  return <li><Link href={href} data-warn={warn || undefined}>{icon && <AppIcon name={icon}/>}<span><strong>{title}</strong>{children && <small>{children}</small>}</span><AppIcon name="arrow"/></Link></li>;
}

type Work = { board: ReturnType<typeof jobBoard<BoardJob>>; more: boolean; top?: ReturnType<typeof readTopProgress> };
async function loadWork(account: string, signal: AbortSignal): Promise<Work | null> {
  const result = await api('/api/v1/technician/jobs', { signal });
  if (result.account !== account) return null;
  const inbox = readTechnicianInbox(result.data) as { jobs: BoardJob[]; has_more: boolean; marks?: Record<string, Mark>; top?: Work['top'] };
  return { board: jobBoard(inbox.jobs, inbox.marks), more: inbox.has_more, top: inbox.top };
}

export function TechnicianProfile() {
  const [mine, setMine] = useState<Own | null>(null);
  const [work, setWork] = useState<Work | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const reads = useRef(0), owner = useRef('');
  const fail = useCallback((caught: unknown) => {
    const next = problemOf(caught);
    setProblem(next);
    if ([401, 403].includes(next.status)) { setMine(null); setWork(null); setNotice(''); }
  }, []);
  const accept = useCallback((next: Own) => {
    if (owner.current !== next.account) { owner.current = next.account; setWork(null); setNotice(''); }
    setMine(next); setProblem(null);
  }, []);
  const load = useCallback(async () => {
    const read = ++reads.current;
    try { const next = await loadSettings(); if (read === reads.current) accept(next); }
    catch (caught) { if (read === reads.current) fail(caught); }
  }, [accept, fail]);
  useEffect(() => {
    const refresh = () => void load();
    queueMicrotask(refresh);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [load]);
  const account = mine?.account;
  useEffect(() => {
    if (!account) return;
    const controller = new AbortController();
    void loadWork(account, controller.signal).then(next => {
      if (controller.signal.aborted) return;
      setWork(next);
      // Opened from the count in the job inbox: the jobs weren't there yet when the page looked for them.
      if (window.location.hash === '#finished') requestAnimationFrame(() => document.getElementById('finished')?.scrollIntoView());
    }).catch(() => { /* the settings work without it */ });
    return () => controller.abort();
  }, [account]);

  async function setVisible(on: boolean) {
    if (busy || !mine) return;
    setBusy(true); setNotice('');
    reads.current++; // a read that started earlier must not replace this answer
    try { accept(await sendSettings(mine.account, { action: on ? 'show' : 'hide' })); setNotice(on ? 'New jobs are on again.' : 'New jobs are off.'); }
    catch (caught) { fail(caught); }
    finally { setBusy(false); }
  }

  const settings = mine?.settings, on = !settings?.hidden_since;
  const others = settings?.stopped_by.filter(reason => reason !== 'hidden') ?? [];
  const top = work?.top;
  return <main className="technician-shell">
    <TechnicianNav current="/technician/profile"/>
    <header className="profile-head"><p className="technician-eyebrow">YOUR PROFILE</p><h1>{settings?.business_name ?? 'Your profile'}</h1>{settings && <p>{settings.description}</p>}</header>
    {problem && <ProblemNotice problem={problem} page="/technician/profile" again={() => void load()}/>}
    {!settings && !problem && <p role="status">Loading your profile…</p>}
    {settings && account && <>
      <PhoneNotice key={`phone:${account}`}/>
      <section className="technician-panel" aria-label="New jobs">
        <label className="profile-switch"><span><strong>Visible for new jobs</strong><small>{on ? 'Skycar sends you new jobs.' : 'Hidden. You get no new jobs.'}</small></span>
          <input type="checkbox" role="switch" checked={on} disabled={busy} onChange={event => void setVisible(event.currentTarget.checked)}/></label>
        {!on && <p>Your booked jobs carry on. A customer can still choose a price you’ve already sent, until it runs out.</p>}
        {notice && <p role="status"><strong>{notice}</strong></p>}
        {others.length > 0 && <div className="profile-stopped"><strong>{on ? 'You’re not getting new jobs yet:' : 'Also needed for new jobs:'}</strong><ul>{others.map(reason => <li key={reason}>{STOPPED_BY[reason].text} <Link href={STOPPED_BY[reason].href}>{STOPPED_BY[reason].link}</Link></li>)}</ul></div>}
      </section>

      <NewsNotice key={`news:${account}`} account={account}/>
      <GoalsCard key={`goals:${account}`} side="technician" account={account}/>
      <LevelCard key={`level:${account}`} account={account}/>
      {top && <section className="technician-panel"><h2>{top.top ? 'You’re a top technician' : 'Become a top technician'}</h2><p>{top.top ? 'You see 24-hour jobs an hour before anyone else, and customers see “Top technician” on your price.' : `Top technicians see 24-hour jobs an hour before anyone else. It takes ${top.need_jobs} finished jobs, ${top.need_ratings} ratings and an average of ${top.need_average} stars.`}</p>{!top.top && <p>You have {top.jobs} {top.jobs === 1 ? 'job' : 'jobs'} and {top.ratings} {top.ratings === 1 ? 'rating' : 'ratings'}{top.average !== null && `, with an average of ${top.average}`}.</p>}</section>}
      {work && <section className="technician-panel" aria-label="Your finished jobs"><FinishedJobs months={work.board.months} more={work.more} extras={{}}/></section>}

      <h2 className="quick-title">Your work</h2>
      <TechnicianFilterSummary key={`filters:${account}`} account={account}/>
      <CleaningPricesPanel key={`prices:${account}`} account={account}/>
      <ul className="profile-list">
        <Row href="/technician/availability" icon="clock" title="Usual hours">When you’re open for work</Row>
        <Row href="/technician/news" icon="star" title="News from Skycar"/>
      </ul>

      <h2 className="quick-title">Settings</h2>
      <ul className="profile-list">
        <Row href="/technician/profile/details" icon="person" title="Update my profile" warn={settings.change?.status === 'declined'}>{settings.change?.status === 'pending' ? 'Skycar is checking your change' : settings.change ? 'We couldn’t accept your last change' : 'Photo, mobile number, business and insurance'}</Row>
        <Row href="/technician/payouts" icon="payouts" title="Payment details">Your bank account, kept by Stripe</Row>
        <Row href="/technician/membership" icon="shield" title="Membership"/>
        <Row href="/technician/profile/password" icon="lock" title="Change password"/>
      </ul>
    </>}
    {/* Always here, also when the profile can't load. */}
    <ul className="profile-list profile-leave">
      <Row href="/auth/sign-out" title="Sign out"/>
      {settings && <Row href="/technician/profile/delete" title="Delete my account"/>}
    </ul>
  </main>;
}
