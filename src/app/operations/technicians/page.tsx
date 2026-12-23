import { featureEnabled } from '@/server/env';
import { TechnicianApplications } from '@/features/technician/application-review';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Technicians | Skycar' };

export default function Page() { return <TechnicianApplications businesses={featureEnabled('BUSINESS')} />; }
