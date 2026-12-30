"use client";
import { useEffect, useState } from 'react';
import { answeredText, bookingWait, quoteWait } from '@/domain/care/wait.mjs';
import { PrivateJourneyPhoto } from './private-photo';
import type { Journey } from './types';
import './quote-wait.css';

/** The time now, kept fresh so a wait never shows a time that has passed. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 10000); return () => window.clearInterval(timer); }, []);
  return now;
}

/** The wait for the first quote: the customer's own car, what is happening now and when to expect the next step. */
export function QuoteWait({ data, account, supportEmail }: { data: Journey; account: string; supportEmail: string | null }) {
  const now = useNow();
  const { stage, title, next } = quoteWait({ wait: data.wait, sentAt: data.request.created_at, now, name: data.asked_first?.waiting ? data.asked_first.name : undefined });
  const over = stage === 'late' || stage === 'none';
  return <section className="quote-wait" data-stage={stage} aria-label="Quote status">
    <div className="quote-wait-car"><span aria-hidden="true"/><span aria-hidden="true"/>
      {data.photos.length ? <PrivateJourneyPhoto key={`${account}:${data.photos[0]}`} id={data.id} slot={data.photos[0]} account={account}/>
        : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 16v-3.2c0-.9.6-1.6 1.4-1.8L7 10.4l2.3-3.2c.4-.5 1-.8 1.600-.8h4.200c.6 0 1.200.3 1.600.8L18.600 10l1.200.4c.7.300 1.200 1 1.200 1.800V16h-2M9 16h6M3 16h2M7.500 10.300h11"/><circle cx="7" cy="16.200" r="1.900"/><circle cx="17" cy="16.200" r="1.900"/></svg>}
    </div>
    <div role="status"><h2>{title}</h2><p className="quote-wait-next">{next}</p></div>
    {stage !== 'connecting' && <p className="quote-wait-leave"><strong>You don’t need to stay here.</strong> {data.wait?.emails
      ? 'We’ll email you when a technician sends a quote.' : 'Your request is saved.'} {data.kind === 'guest'
      ? 'To find it again, open Skycar on this phone. It’s on the first page, in your Garage and in My Jobs.' : 'You’ll find it again in My Jobs.'}</p>}
    {over && supportEmail && <p>Questions? <a href={`mailto:${supportEmail}`}>Email Skycar</a>. You can also cancel below.</p>}
    <p>Technicians answer from 8 am to 6 pm, Adelaide time. You pay nothing until you’ve chosen a quote and your booking is confirmed.</p>
  </section>;
}

/** After choosing a quote: when Skycar will confirm it. */
export function BookingWait({ data }: { data: Journey }) {
  const wait = bookingWait({ wait: data.wait, now: useNow() });
  return wait && <p className="booking-wait" role="status"><strong>{wait.next}</strong> {data.wait?.emails ? 'You don’t need to stay here: we’ll email you.' : 'You don’t need to stay here: come back to this page at any time.'} You pay once it’s confirmed.</p>;
}

export function QuotesAnswered({ data, quotes }: { data: Journey; quotes: number }) {
  const text = data.wait && quotes ? answeredText(data.wait.asked, quotes) : null;
  return text && <p className="care-help" role="status">{text}</p>;
}
