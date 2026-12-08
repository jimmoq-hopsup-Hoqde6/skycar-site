import { saveReminders } from '@/server/garage/reminders';
export const dynamic = 'force-dynamic';
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return saveReminders(request, (await params).id);
}
