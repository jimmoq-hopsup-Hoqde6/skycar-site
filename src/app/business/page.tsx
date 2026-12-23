import { connection } from 'next/server';
import { notFound } from 'next/navigation';
import { BusinessHome } from '@/features/business/business-home';
import { featureEnabled } from '@/server/env';

export const metadata = { title: 'Business account | Skycar' };

export default async function Page() {
  await connection();
  if (!featureEnabled('BUSINESS')) notFound();
  return <BusinessHome accountsOpen={featureEnabled('ACCOUNTS')} />;
}
