import { createGoogleCalendarHandlers } from '@/server/google/calendar-http.mjs';
import { googleCalendar } from '@/server/google/calendar';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = createGoogleCalendarHandlers(googleCalendar).callback;
