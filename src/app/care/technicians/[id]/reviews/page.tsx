import { notFound } from 'next/navigation';
import { featureEnabled } from '@/server/env';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import '@/features/care/journey/journey.css';
export const dynamic = 'force-dynamic';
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
      <header className="journey-header">
        <h1>{data.name}</h1>
        <p>
          {data.count
            ? data.average +
              ' out of 5 · ' +
              data.count +
              ' verified ' +
              (data.count === 1 ? 'review' : 'reviews')
            : 'No verified reviews yet.'}
        </p>
      </header>
      {data.count > 20 && <p>Showing the latest 20 reviews.</p>}
      {data.reviews.map((r: { stars: number; comment: string; created_at: string }, i: number) => (
        <article className="journey-panel" key={i}>
          <h2>{r.stars} out of 5</h2>
          <p>
            Verified booking ·{' '}
            {new Intl.DateTimeFormat('en-AU', { dateStyle: 'medium', timeZone: 'Australia/Adelaide' }).format(
              new Date(r.created_at),
            )}
          </p>
          {r.comment && <p>{r.comment}</p>}
        </article>
      ))}
    </main>
  );
}
