import { WeekCalendar } from '@/features/technician/week-calendar';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your calendar | Skycar' };

export default function Page() {
  return <WeekCalendar />;
}
