'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from './types';
import './journey.css';
type Review = { expert: string; expert_id: string; eligible: boolean; submitted: boolean };
export function TechnicianReviewForm({ id }: { id: string }) {
  const [state, setState] = useState<Review | null>(null),
    [account, setAccount] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const path = '/api/v1/care/journey/' + id + '/review';
  useEffect(() => {
    let current = true;
    api(path)
      .then((r) => {
        if (current) {
          setState(r.data);
          setAccount(r.account ?? '');
        }
      })
      .catch((e) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [path]);
  return (
    <main className="journey-shell technician-review-page">
      <nav>
        <Link href={'/care/journey/' + id}>Back to your booking</Link>
      </nav>
      <section className="journey-panel">
        <h1>Review {state?.expert ?? 'your technician'}</h1>
        {error && <p role="alert">{error}</p>}
        {state?.submitted ? (
          <>
            <p role="status">Your verified booking review is published.</p>
            <Link href={'/care/technicians/' + state.expert_id + '/reviews'}>View technician reviews</Link>
          </>
        ) : state?.eligible ? (
          <form
            onSubmit={async (event) => {
              event.preventDefault();
              if (busy) return;
              const form = new FormData(event.currentTarget);
              setBusy(true);
              setError('');
              try {
                const result = await api(path, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    stars: Number(form.get('stars')),
                    comment: form.get('comment'),
                    account,
                  }),
                });
                if (result.account !== account) throw new Error('Your account changed. Reopen the booking.');
                setState({ ...state, submitted: true });
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Could not save your review.');
              } finally {
                setBusy(false);
              }
            }}
          >
            <fieldset disabled={busy}>
              <legend>How was the service?</legend>
              <label className="care-field" htmlFor="review-stars">
                Rating
              </label>
              <select id="review-stars" name="stars" defaultValue="" required>
                <option disabled value="">
                  Choose a rating
                </option>
                {[5, 4, 3, 2, 1].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'star' : 'stars'}
                  </option>
                ))}
              </select>
              <label className="care-field">
                Public review (optional)
                <textarea
                  name="comment"
                  maxLength={500}
                  placeholder="What should other customers know about the work?"
                />
              </label>
              <p>
                Your rating and comment appear on the technician’s profile as a verified booking. Leave out
                names, contact details and addresses.
              </p>
              <button className="care-entry-button">Publish review</button>
            </fieldset>
          </form>
        ) : (
          <p role="status">
            {state
              ? 'Reviews open once you and the technician have confirmed the work.'
              : error
                ? ''
                : 'Checking this booking…'}
          </p>
        )}
      </section>
    </main>
  );
}
