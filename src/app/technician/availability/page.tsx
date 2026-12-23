import { TechnicianSchedule } from '@/features/technician/schedule';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Technician availability | Skycar' };

export default function Page() {
  return <TechnicianSchedule />;
}
