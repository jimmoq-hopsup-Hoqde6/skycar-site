'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, JourneyApiError } from './types';
import '../request-form.css';
import './journey.css';
import './technician-review.css';

type Review = { expert: string; expert_id: string; eligible: boolean; submitted: boolean };
const labels = ['Tap a star to rate', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

export function TechnicianReviewForm({ id }: { id: string }) {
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

  const review = booking?.review;
  return (
    <main className="journey-shell technician-review-page">
      <nav className="journey-nav">
        <Link className="care-entry-wordmark" href="/">skycar<span>●</span></Link>
        <Link href={'/care/journey/' + id}>Back to booking</Link>
      </nav>
      <header className="journey-header">
        <p className="eyebrow">TECHNICIAN REVIEW</p>
        <h1>{review?.submitted ? 'Thanks for your review' : 'How was the work?'}</h1>
        {review && <p className="rating-business">{review.expert}</p>}
      </header>
      {error && <p className="care-entry-warning" role="alert">{error}</p>}
      {booking && review?.submitted ? (
        <section className="journey-panel">
          <p role="status">Your verified booking review is published.</p>
          <Link className="technician-profile-link" href={'/care/technicians/' + review.expert_id + '/reviews'}>View technician reviews</Link>
        </section>
      ) : booking && review?.eligible ? (
        <RatingForm key={booking.account} busy={busy} publish={publish} />
      ) : !error && (
        <p role="status">{review ? 'Reviews open once you and the technician have confirmed the work.' : 'Checking this booking…'}</p>
      )}
    </main>
  );
}

function RatingForm({ busy, publish }: { busy: boolean; publish: (stars: number, comment: string) => Promise<void> }) {
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  return (
    <form className="journey-panel rating-form" onSubmit={e => { e.preventDefault(); void publish(stars, comment); }}>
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
