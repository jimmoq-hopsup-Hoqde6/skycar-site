"use client";
import Link from 'next/link';
import type { ReactNode } from 'react';
import { GUARANTEE_DAYS, WARRANTY_YEARS, aftercareCover } from '@/domain/care/aftercare.mjs';
import { date, type Journey } from './types';
import './aftercare.css';

/** One short promise beside a price, before the customer books. */
export function AftercareNote({ warranty }: { warranty: boolean }) {
  return <p className="aftercare-note"><strong>{GUARANTEE_DAYS}-day satisfaction guarantee{warranty && ` and ${WARRANTY_YEARS}-year repair warranty`}.</strong> Not happy with the work? Tell us within {GUARANTEE_DAYS} days and your technician comes back to put it right at no extra cost. This is on top of your rights under Australian Consumer Law. <Link href="/guarantee">How it works</Link></p>;
}

type Props = { journey: Journey; now: number; terms: ReactNode; details: string; disabled: boolean; onDetails: (value: string) => void; onReport: () => void };

/** What the customer can still do after the job, including once they've confirmed the work (D-017). */
export function Aftercare({ journey, now, terms, details, disabled, onDetails, onReport }: Props) {
  const { aftercare } = journey, review = journey.completion_review.state;
  if (journey.state !== 'completed' || !aftercare || review === 'issue_reported' || review === null) return null;
  const cover = aftercareCover(aftercare, now);
  const title = cover === 'guarantee' ? `${GUARANTEE_DAYS}-day satisfaction guarantee` : cover === 'warranty' ? `${WARRANTY_YEARS}-year repair warranty` : 'If something isn’t right';
  return <section className="journey-panel journey-aftercare" aria-label="After the job"><p className="eyebrow">AFTER THE JOB</p><h2>{title}</h2>
    {cover === 'guarantee' && <p>Not happy with the work? Tell us by <strong>{date(aftercare.guarantee_until)}</strong>{review === 'awaiting_review' && ', even after you finish the job,'} and your technician comes back to put it right at no extra cost.</p>}
    {cover === 'warranty' && <p>If a fault in the repair shows up, tell us by <strong>{date(aftercare.warranty_until!)}</strong> and we’ll repair it at no cost to you.</p>}
    {cover === 'guarantee' && aftercare.warranty_until && <p>Your repair also has a {WARRANTY_YEARS}-year workmanship warranty, until {date(aftercare.warranty_until)}.</p>}
    {cover === 'ended' && <p>Your {GUARANTEE_DAYS}-day guarantee has ended, but your rights under Australian Consumer Law haven’t. If there’s a problem with the work, contact us using the details below.</p>}
    {review === 'confirmed' && cover !== 'ended' && <form onSubmit={event => { event.preventDefault(); onReport(); }}><fieldset disabled={disabled}>
      <label className="care-field">What isn’t right?<textarea value={details} onChange={event => onDetails(event.target.value)} minLength={10} maxLength={2000} required placeholder="Describe what you can see and where."/></label>
      <button className="journey-text-button" type="submit">Ask for it to be put right</button></fieldset></form>}
    <details><summary>Full wording and your legal rights</summary><div className="aftercare-terms">{terms}</div></details>
  </section>;
}
