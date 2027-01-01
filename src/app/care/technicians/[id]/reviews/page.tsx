import Link from 'next/link';
import { notFound } from 'next/navigation';
import { featureEnabled } from '@/server/env';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { readTechnicianProfile } from '@/domain/care/technician-profile.mjs';
import { PastRepairs } from '@/features/care/journey/past-repairs';
import { repairGalleries } from '@/server/care/repair-photos';
import { TechnicianProfileFacts } from '@/features/care/journey/technician-profile';
import '@/features/care/request-form.css';
import '@/features/care/journey/journey.css';
import '@/features/care/journey/technician-review.css';
import { SkycarHome } from '@/components/skycar-logo';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Technician profile | Skycar' };
type Review = { stars: number; comment: string; date: string };
const dateFormat = new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeZone: 'Australia/Adelaide' });

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!featureEnabled('CARE') || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) notFound();
  const db = createSupabaseTrustedServerClient();
  const [{ data, error }, profiles, repairs] = await Promise.all([
    db.rpc('care_review_profile', { p_expert: id }),
    db.rpc('care_technician_profiles', { p_experts: [id] }),
    repairGalleries(db, [id], 12),
  ]);
  if (error) throw new Error('Technician reviews are unavailable.');
  if (!data) notFound();
  // Jobs done and next free day are extras: the reviews still show if they are unavailable.
  const profile = profiles.error ? undefined : readTechnicianProfile(profiles.data?.[id.toLowerCase()]);
  return (
    <main className="journey-shell technician-review-page">
      <nav className="journey-nav">
        <SkycarHome/>
        <Link href="/care/start">Request a quote</Link>
      </nav>
      <header className="journey-header">
        <p className="eyebrow">TECHNICIAN PROFILE</p>
        <h1>{data.name}</h1>
        {profile ? <TechnicianProfileFacts profile={profile} /> : <p className="rating-summary">{data.count ? (
          <><strong><span aria-hidden="true">★ </span>{Number(data.average).toFixed(1)} / 5</strong>
            {data.count} verified {data.count === 1 ? 'review' : 'reviews'}</>
        ) : 'No verified reviews yet.'}</p>}
      </header>
      {repairs[id.toLowerCase()] && <PastRepairs gallery={repairs[id.toLowerCase()]} />}
      {data.count > 0 && repairs[id.toLowerCase()] && <h2 className="past-repairs-reviews">Reviews</h2>}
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
