"use client";
import Link from 'next/link';
import { useEffect } from 'react';
import { REFERRAL_OFFER, showCode } from '@/domain/care/credit.mjs';
import { wholeDollars } from './dollars';
import { saveFriendCode } from './saved-code';
import './referrals.css';
import { SkycarHome } from '@/components/skycar-logo';

export function FriendInvite({ code }: { code: string }) {
  useEffect(() => saveFriendCode(code), [code]);
  const off = wholeDollars(REFERRAL_OFFER.friend_cents);
  return <main className="invite-shell invite-landing">
    <nav className="invite-nav"><SkycarHome/></nav>
    <header><p className="eyebrow">FROM A FRIEND</p><h1>{off} off your first Skycar job</h1>
      <p>Local technicians repair scratches and dents, or clean your car, at your place.</p></header>
    <section className="invite-panel">
      <p className="invite-code-label">Your friend’s code</p>
      <p className="invite-code">{showCode(code)}</p>
      <p>We’ll fill it in when you pay. If you pay on another device, type it in there.</p>
      <Link className="invite-primary" href="/care/start">Book a service</Link>
    </section>
    <p className="invite-small">For new customers, on a first job of {wholeDollars(REFERRAL_OFFER.friend_min_total_cents)} or more. One discount per person. It can’t be swapped for cash.</p>
  </main>;
}
