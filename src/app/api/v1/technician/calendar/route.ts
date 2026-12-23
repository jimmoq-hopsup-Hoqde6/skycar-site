import { createCalendarHandlers } from '@/server/technician/calendar-http.mjs';
import { changeTechnicianCalendar, readTechnicianCalendarDays } from '@/server/technician/calendar-repository';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handlers = createCalendarHandlers({ read: readTechnicianCalendarDays, change: changeTechnicianCalendar });
export const GET = handlers.read;
export const POST = handlers.change;
