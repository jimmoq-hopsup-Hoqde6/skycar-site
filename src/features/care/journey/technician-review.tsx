'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, JourneyApiError } from './types';
import '../request-form.css';
import './journey.css';
import './technician-review.css';
import '../saved-technicians.css';
import { SkycarHome } from '@/components/skycar-logo';

type Review = { expert: string; expert_id: string; eligible: boolean; submitted: boolean; saved?: boolean | null; google_review?: string | null };
const labels = ['Tap a star to rate', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

function useTechnicianReview(id: string) {
  const [booking, setBooking] = useState<{ review: Review; account: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = '/api/v1/care/journey/' + id + '/review';

  useEffect(() => {
    let active = true;
    let request: AbortController;
    function load() {
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      api(path, { signal }).then(({ data, account }) => {
        if (!active || signal.aborted) return;
        if (!account || !data?.expert_id || typeof data.eligible !== 'boolean' || typeof data.submitted !== 'boolean')
          throw new Error('We couldn’t verify this booking. Reopen it to try again.');
        setBooking({ review: data, account });
        setError('');
      }).catch(e => {
        if (!active || signal.aborted) return;
        setBooking(null);
        setError(e.message);
      });
    }
    load();
    window.addEventListener('focus', load);
    window.addEventListener('pageshow', load);
    return () => {
      active = false;
      request.abort();
      window.removeEventListener('focus', load);
      window.removeEventListener('pageshow', load);
    };
  }, [path]);

  async function publish(stars: number, comment: string) {
    if (!booking || busy) return;
    const { account } = booking;
    setBusy(true);
    setError('');
    try {
      const result = await api(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stars, comment, account }),
      });
      if (result.account !== account || result.data?.submitted !== true) {
        setBooking(null);
        setError('Reopen your booking to check whether the review was published.');
        return;
      }
      setBooking(current => current?.account === account
        ? { account, review: { ...current.review, submitted: true } } : current);
    } catch (e) {
      if (e instanceof JourneyApiError && [401, 403, 404, 409].includes(e.status)) setBooking(null);
      setError(e instanceof Error ? e.message : 'Could not save your review.');
    } finally {
      setBusy(false);
    }
  }

  async function keep(saved: boolean) {
    if (!booking || busy) return;
    const { account } = booking;
    setBusy(true);
    setError('');
    try {
      const result = await api('/api/v1/care/journey/' + id + '/saved-technician', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keep: saved, account }),
      });
      if (result.account !== account || result.data?.saved !== saved) throw new Error('We couldn’t check that. Please try again.');
      setBooking(current => current?.account === account
        ? { account, review: { ...current.review, saved } } : current);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save your technician.');
    } finally {
      setBusy(false);
    }
  }

  return { booking, busy, error, publish, keep };
}

/** The rating prompt on the customer's booking, shown as soon as the job is done and paid. */
export function RateTechnician({ id, focus }: { id: string; focus: boolean }) {
  const { booking, busy, error, publish, keep } = useTechnicianReview(id);
  const title = useRef<HTMLHeadingElement>(null);
  const review = booking?.review;
  const ready = !!review?.eligible;
  // Straight after the customer confirms the work, bring the rating to them.
  useEffect(() => {
    if (!focus || !ready) return;
    title.current?.focus({ preventScroll: true });
    title.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [focus, ready]);
  if (!review && !error) return null;
  return (
    <section className="journey-panel rating-form rate-technician" aria-label="Rate your technician">
      <p className="eyebrow">JOB DONE</p>
      <h2 ref={title} tabIndex={-1}>{review?.submitted ? 'Thanks for your rating' : 'Rate your technician'}</h2>
      {review && <p className="rating-business">{review.submitted ? <>It now counts towards {review.expert}’s profile. <Link className="technician-profile-link" href={'/care/technicians/' + review.expert_id + '/reviews'}>See their profile</Link></> : <>How did {review.expert} do?</>}</p>}
      {error && <p className="care-entry-warning" role="alert">{error}</p>}
      {booking && ready && !review.submitted && <RatingForm key={booking.account} busy={busy} publish={publish} />}
      {booking && review?.submitted && <GoogleReview id={id} account={booking.account} url={review.google_review} />}
      {booking && ready && <KeepTechnician review={review} guest={booking.account.startsWith('guest:')} busy={busy} keep={keep} />}
    </section>
  );
}

/** Shown to everyone who rated, and worded the same whatever they rated. Google's rules: docs/GOOGLE_REVIEWS.md. */
function GoogleReview({ id, account, url }: { id: string; account: string; url?: string | null }) {
  if (!url) return null;
  // Only saves them the reminder email, so a failure doesn't matter.
  const opened = () => void fetch('/api/v1/care/journey/' + id + '/review/google', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account }), keepalive: true,
  }).catch(() => {});
  return (
    <div className="google-review">
      <h3>Review Skycar on Google too?</h3>
      <p>It takes about a minute and helps others decide. You’ll need a Google account.</p>
      <a className="care-entry-button" href={url} target="_blank" rel="noopener noreferrer" onClick={opened}>Review Skycar on Google</a>
    </div>
  );
}

function KeepTechnician({ review, guest, busy, keep }: { review: Review; guest: boolean; busy: boolean; keep: (saved: boolean) => Promise<void> }) {
  if (typeof review.saved !== 'boolean') return null;
  return (
    <div className="keep-technician">
      {review.saved ? <>
        <p role="status"><strong>{review.expert} is saved for your next service.</strong></p>
        <p>Next time you book, you can ask them first.</p>
        <div className="saved-actions">
          <Link className="technician-profile-link" href="/care/technicians">See your technicians</Link>
          <button type="button" className="journey-text-button" disabled={busy} onClick={() => void keep(false)}>Remove</button>
        </div>
      </> : <>
        <button type="button" className="journey-keep-button" disabled={busy} onClick={() => void keep(true)}>Keep this technician for your next service</button>
        <p>Next time you book, you can ask them first.{guest ? ' Saved in this browser, no account needed.' : ''}</p>
      </>}
    </div>
  );
}

export function TechnicianReviewForm({ id }: { id: string }) {
  const { booking, busy, error, publish, keep } = useTechnicianReview(id);
  const review = booking?.review;
  return (
    <main className="journey-shell technician-review-page">
      <nav className="journey-nav">
        <SkycarHome/>
        <Link href={'/care/journey/' + id}>Back to booking</Link>
      </nav>
      <header className="journey-header">
        <p className="eyebrow">TECHNICIAN REVIEW</p>
        <h1>{review?.submitted ? 'Thanks for your review' : 'Rate your technician'}</h1>
        {review && <p className="rating-business">{review.expert}</p>}
      </header>
      {error && <p className="care-entry-warning" role="alert">{error}</p>}
      {booking && review?.submitted ? (
        <section className="journey-panel">
          <p role="status">Your verified booking review is published.</p>
          <Link className="technician-profile-link" href={'/care/technicians/' + review.expert_id + '/reviews'}>View technician reviews</Link>
          <GoogleReview id={id} account={booking.account} url={review.google_review} />
          {review.eligible && <KeepTechnician review={review} guest={booking.account.startsWith('guest:')} busy={busy} keep={keep} />}
        </section>
      ) : booking && review?.eligible ? (
        <section className="journey-panel rating-form">
          <RatingForm key={booking.account} busy={busy} publish={publish} />
          <KeepTechnician review={review} guest={booking.account.startsWith('guest:')} busy={busy} keep={keep} />
        </section>
      ) : !error && (
        <p role="status">{review ? 'Reviews open once the job is finished.' : 'Checking this booking…'}</p>
      )}
    </main>
  );
}

function RatingForm({ busy, publish }: { busy: boolean; publish: (stars: number, comment: string) => Promise<void> }) {
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  return (
    <form onSubmit={e => { e.preventDefault(); void publish(stars, comment); }}>
      <fieldset disabled={busy}>
        <legend className="sr-only">Your rating</legend>
        <div className="rating-options">
          {[1, 2, 3, 4, 5].map(n => (
            <label key={n} data-filled={stars >= n}>
              <input type="radio" name="stars" value={n} required checked={stars === n}
                onChange={() => setStars(n)} aria-label={n === 1 ? '1 star' : n + ' stars'} />
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.96 6 6.61.96-4.78 4.66 1.13 6.58L12 17.7l-5.92 3.1 1.13-6.58-4.78-4.66 6.61-.96z" /></svg>
            </label>
          ))}
        </div>
        <p className="rating-choice" aria-live="polite">{labels[stars]}</p>
        <label className="rating-label" htmlFor="rating-comment">Public review <span>(optional)</span></label>
        <textarea id="rating-comment" name="comment" value={comment} maxLength={500}
          onChange={e => setComment(e.target.value)} aria-describedby="rating-privacy"
          placeholder="What stood out about the repair or service?" />
        <span className="rating-counter">{comment.length} / 500</span>
        <p id="rating-privacy">Your stars and comment will appear publicly as a verified booking. Leave out names, contact details and addresses.</p>
        <button className="care-entry-button" disabled={busy || !stars}>{busy ? 'Publishing…' : 'Publish review'}</button>
      </fieldset>
      <p className="rating-note">Your review won’t affect the technician’s payout.</p>
    </form>
  );
}
