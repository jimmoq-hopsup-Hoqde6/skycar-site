"use client";
import Link from 'next/link';
import { useEffect } from 'react';
import { REFERRAL_POINTS, showCode } from '@/domain/care/credit.mjs';
import { saveFriendCode } from './saved-code';
import './referrals.css';
import { SkycarHome } from '@/components/skycar-logo';

export function FriendInvite({ code }: { code: string }) {
  useEffect(() => saveFriendCode(code), [code]);
  return <main className="invite-shell invite-landing">
    <nav className="invite-nav"><SkycarHome/></nav>
    <header><p className="eyebrow">FROM A FRIEND</p><h1>Your friend thinks you’ll like Skycar</h1>
      <p>Local technicians repair scratches and dents, or clean your car, at your place.</p></header>
    <section className="invite-panel">
      <p className="invite-code-label">Your friend’s code</p>
      <p className="invite-code">{showCode(code)}</p>
      <p>We’ll fill it in when you pay, so your friend gets a thank-you from us. It doesn’t change your price. If you pay on another device, type it in there.</p>
      <Link className="invite-primary" href="/care/start">Book a service</Link>
    </section>
    <p className="invite-small">Your friend gets {REFERRAL_POINTS} points towards a reward once your first job is finished. Invite someone yourself, and you can get the same.</p>
  </main>;
}
