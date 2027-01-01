"use client";
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { OLD_REWARD_MIN_CENTS, readReferrals, REFERRAL_POINTS, showCode } from '@/domain/care/credit.mjs';
import { api, JourneyApiError } from '@/features/care/journey/types';
import { wholeDollars } from './dollars';
import './referrals.css';
import { SkycarHome } from '@/components/skycar-logo';

type Referrals = ReturnType<typeof readReferrals>;
type Reward = Referrals['rewards'][number];

const PATH = '/api/v1/care/referrals';
const day = new Intl.DateTimeFormat('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Adelaide' });
const rewardStatus = (reward: Reward) => ({
  ready: `Ready. Use it by ${day.format(new Date(reward.expires_at))}.`, used: 'Used',
  expired: `Expired on ${day.format(new Date(reward.expires_at))}`, cancelled: 'Cancelled, because your friend’s job was refunded',
})[reward.state];

export function InviteFriends() {
  const [saved, setSaved] = useState<Referrals | null>(null);
  const [error, setError] = useState('');
  const [signIn, setSignIn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async (create = false) => {
    setBusy(true);
    try {
      const { data } = await api(PATH, create ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' } : {});
      setSaved(readReferrals(data)); setError(''); setSignIn(false);
    } catch (caught) {
      const signedOut = caught instanceof JourneyApiError && caught.status === 401;
      if (signedOut) setSaved(null);
      setSignIn(signedOut);
      setError(caught instanceof Error ? caught.message : 'Your rewards could not be loaded.');
    } finally { setBusy(false); }
  }, []);
  useEffect(() => { queueMicrotask(() => void load()); }, [load]);

  const link = saved?.code ? `${window.location.origin}/invite/${saved.code}` : '';
  async function share() {
    setNotice('');
    const text = 'Skycar repairs scratches and dents, or cleans your car, at your place.';
    if (typeof navigator.share === 'function') {
      try { await navigator.share({ title: 'Skycar', text, url: link }); return; }
      catch (caught) { if (caught instanceof DOMException && caught.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(`${text} ${link}`); setNotice('Copied. Paste it into a message to your friend.'); }
    catch { setNotice('Your browser didn’t let us copy. Press and hold the link to copy it.'); }
  }

  const ready = saved?.rewards.filter(reward => reward.state === 'ready') ?? [];
  return <main className="invite-shell">
    <nav className="invite-nav"><SkycarHome/><Link href="/garage/jobs">My Jobs</Link></nav>
    <header><p className="eyebrow">INVITE A FRIEND</p><h1>Invite a friend, get {REFERRAL_POINTS} points</h1>
      <p>Once your friend’s first Skycar job is finished and they’re happy, your reward bar moves forward.</p></header>
    {error && <section className="invite-panel" role="alert"><p>{error}</p>{signIn
      ? <Link className="invite-primary" href="/auth/sign-in?next=%2Fgarage%2Finvite">Sign in</Link>
      : !saved && <button type="button" className="invite-primary" disabled={busy} onClick={() => void load()}>Try again</button>}</section>}
    {!saved && !error && <p role="status">Loading your code…</p>}
    {saved && <>
      <section className="invite-panel" aria-labelledby="invite-code-title">
        <h2 id="invite-code-title">Your code</h2>
        {saved.code ? <>
          <p className="invite-code">{showCode(saved.code)}</p>
          <p className="invite-link">{link}</p>
          <button type="button" className="invite-primary" onClick={() => void share()}>Share with a friend</button>
        </> : <><p>Get your own code to share. It takes one tap.</p>
          <button type="button" className="invite-primary" disabled={busy} onClick={() => void load(true)}>Get my code</button></>}
        {notice && <p role="status">{notice}</p>}
      </section>
      <section className="invite-panel" aria-labelledby="invite-rewards-title">
        <h2 id="invite-rewards-title">Your friends</h2>
        {!saved.friends_counted && !saved.friends_waiting && <p>No points yet. They count once a friend’s first job is finished.</p>}
        {!!saved.friends_counted && <p><strong>{saved.friends_counted * REFERRAL_POINTS} points</strong> from {saved.friends_counted === 1 ? '1 friend' : `${saved.friends_counted} friends`}. <Link href="/garage#reward">See your reward bar</Link></p>}
        {!!saved.friends_waiting && <p>{saved.friends_waiting === 1 ? '1 friend has booked. Your points count once they confirm the finished work.' : `${saved.friends_waiting} friends have booked. Your points count once they confirm the finished work.`}</p>}
        {!!saved.rewards.length && <h3>{ready.length ? `You still have ${wholeDollars(ready.reduce((sum, reward) => sum + reward.amount_cents, 0))} to use` : 'Your earlier rewards'}</h3>}
        {!!saved.rewards.length && <ul className="invite-rewards">{saved.rewards.map((reward, index) => <li key={index} data-state={reward.state}><strong>{wholeDollars(reward.amount_cents)}</strong><span>{rewardStatus(reward)}</span></li>)}</ul>}
        {!!ready.length && <p>We take it off by itself when you pay for your next job of {wholeDollars(OLD_REWARD_MIN_CENTS)} or more.</p>}
      </section>
      <section className="invite-panel" aria-labelledby="invite-rules-title">
        <h2 id="invite-rules-title">How it works</h2>
        <ul className="invite-rules">
          <li>Your friend must be new to Skycar, and enter your code before they pay.</li>
          <li>Any first job counts, big or small. They pay the normal price.</li>
          <li>You get {REFERRAL_POINTS} points for each friend once they confirm the finished work.</li>
          <li>Your friend can get the same by inviting someone themselves.</li>
          <li>If your friend’s job is refunded, those points go again.</li>
          <li>Points can’t be swapped for cash.</li>
        </ul>
      </section>
    </>}
  </main>;
}
