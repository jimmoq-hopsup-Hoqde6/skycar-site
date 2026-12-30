import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { withCar } from '@/domain/care/service-choices';
import { readSupportContact } from '@/domain/care/support-contact';
import { CareRequestForm } from '@/features/care/request-form';
import { carScanMode } from '@/server/vehicle/identify-http';
export const metadata = { title:'Request using your Garage | Skycar' };
/** The Garage's booking links come here. With the photo flow on they go straight into it, with the car already chosen. */
export default async function GarageCareRequestPage({ searchParams }: { searchParams: Promise<{ vehicle?: string | string[] }> }) {
  await connection();
  if (carScanMode() !== 'off') redirect(withCar('/care/start', (await searchParams).vehicle));
  return <CareRequestForm supportContact={readSupportContact(process.env)}/>;
}
