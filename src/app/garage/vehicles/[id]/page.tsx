import { connection } from 'next/server';
import { CarPage } from '@/features/garage/car-page';
import { getPublicEnvironment } from '@/server/env';
import { carScanMode } from '@/server/vehicle/identify-http';

export const metadata = { title: 'Your car | Skycar' };

export default async function GarageCarPage({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  // The price screen is offered here only when the home page offers it too.
  const quotes = carScanMode() !== 'off' || getPublicEnvironment() === 'demo';
  return <CarPage vehicleId={(await params).id} quoteHref={quotes ? '/care/quote' : null}/>;
}
