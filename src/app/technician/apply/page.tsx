import { featureEnabled } from '@/server/env';
import { TechnicianApplication } from '@/features/technician/application';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Work with Skycar | Skycar' };

export default function Page() { return <TechnicianApplication contractors={featureEnabled('CONTRACTORS')} />; }
