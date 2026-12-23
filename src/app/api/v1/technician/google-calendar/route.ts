import { createGoogleCalendarHandlers } from '@/server/google/calendar-http.mjs';
import { googleCalendar } from '@/server/google/calendar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handlers = createGoogleCalendarHandlers(googleCalendar);
export const GET = handlers.read;
export const POST = handlers.change;
