import { StopReviewEmails } from '@/features/care/stop-review-emails';

export const metadata = { title: 'Review emails | Skycar', robots: { index: false }, referrer: 'no-referrer' as const };
type Query = { booking?: string | string[]; key?: string | string[] };
export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const { booking, key } = await searchParams;
  return <StopReviewEmails booking={String(booking ?? '')} reviewKey={String(key ?? '')} />;
}
