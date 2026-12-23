import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import { BusinessReview } from '@/features/business/business-review';
import { featureEnabled } from '@/server/env';

export const metadata = { title: 'Businesses | Skycar' };

export default async function Page() {
  await connection();
  if (!featureEnabled('BUSINESS')) notFound();
  return <BusinessReview />;
}
