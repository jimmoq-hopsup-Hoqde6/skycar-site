'use client';

import { useState } from 'react';
import { SkycarHome } from '@/components/skycar-logo';
import './request-form.css';
import './journey/journey.css';
import './journey/technician-review.css';

/** Asks for one tap, because some email apps open every link by themselves. */
export function StopReviewEmails({ booking, reviewKey }: { booking: string; reviewKey: string }) {
  const [state, setState] = useState<'ask' | 'busy' | 'done'>('ask');
  const [error, setError] = useState('');
  async function stop() {
    setState('busy');
    setError('');
    try {
      const response = await fetch('/api/v1/care/reviews/stop', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ booking, key: reviewKey }),
      });
      if (response.ok) { setState('done'); return; }
      setError(response.status === 404 ? 'This link isn’t complete. Open it again from the email, or reply to the email and we’ll do it for you.' : 'That didn’t go through. Please try again.');
    } catch { setError('That didn’t go through. Please try again.'); }
    setState('ask');
  }
  return (
    <main className="journey-shell technician-review-page">
      <nav className="journey-nav"><SkycarHome /></nav>
      <header className="journey-header">
        <h1>{state === 'done' ? 'You won’t get review emails' : 'Stop review emails?'}</h1>
      </header>
      <section className="journey-panel">
        {state === 'done' ? <p role="status">We won’t email you about reviews again. You still get emails about your bookings.</p> : <>
          <p>We’ll stop emailing you about reviews. You still get emails about your bookings.</p>
          {error && <p className="care-entry-warning" role="alert">{error}</p>}
          <button type="button" className="care-entry-button" disabled={state === 'busy'} onClick={() => void stop()}>{state === 'busy' ? 'Stopping…' : 'Stop review emails'}</button>
        </>}
      </section>
    </main>
  );
}
