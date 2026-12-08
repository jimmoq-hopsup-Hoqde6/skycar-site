import { listReminders } from '@/server/garage/reminders';
export const dynamic = 'force-dynamic';
export const GET = () => listReminders();
