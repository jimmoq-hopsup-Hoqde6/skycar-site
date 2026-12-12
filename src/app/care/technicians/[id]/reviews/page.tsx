import Link from 'next/link';
import { notFound } from 'next/navigation';
import { featureEnabled } from '@/server/env';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import '@/features/care/request-form.css';
import '@/features/care/journey/journey.css';
import '@/features/care/journey/technician-review.css';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Verified technician reviews | Skycar' };
type Review = { stars: number; comment: string; date: string };
const dateFormat = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeZone: 'Australia/Adelaide' });

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!featureEnabled('CARE') || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) notFound();
  const { data, error } = await createSupabaseTrustedServerClient().rpc('care_review_profile', {
    p_expert: id,
  });
  if (error) throw new Error('Technician reviews are unavailable.');
  if (!data) notFound();
  return (
    <main className="journey-shell technician-review-page">
      <nav className="journey-nav">
        <Link className="care-entry-wordmark" href="/">skycar<span>●</span></Link>
        <Link href="/care/request">Request a quote</Link>
      </nav>
      <header className="journey-header">
        <p className="eyebrow">TECHNICIAN REVIEWS</p>
        <h1>{data.name}</h1>
        <p className="rating-summary">{data.count ? (
          <><strong><span aria-hidden="true">★ </span>{Number(data.average).toFixed(1)} / 5</strong>
            {data.count} verified {data.count === 1 ? 'review' : 'reviews'}</>
        ) : 'No verified reviews yet.'}</p>
      </header>
      {data.count > 20 && <p>Showing the latest 20 reviews.</p>}
      {data.reviews.map((review: Review, i: number) => (
        <article className="journey-panel rating-post" key={i}>
          <div>
            <h2 aria-label={review.stars + ' out of 5'}>
              <span aria-hidden="true">{'★'.repeat(review.stars)}<span>{'☆'.repeat(5 - review.stars)}</span></span>
            </h2>
            <time dateTime={review.date}>{dateFormat.format(new Date(review.date))}</time>
          </div>
          {review.comment && <p>{review.comment}</p>}
          <small>✓ Verified booking</small>
        </article>
      ))}
    </main>
  );
}
