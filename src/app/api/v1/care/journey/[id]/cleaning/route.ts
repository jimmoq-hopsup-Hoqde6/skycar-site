import { bookCleaning, chooseCleaning, cleaningTimes } from '@/server/care/cleaning';
import { journeyAccess } from '@/server/care/journey/repository';
import { commandBody, identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { kickJourneyNotifications } from '@/server/notifications/run';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

/** Free start times for one price-list quote. */
export async function GET(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const access = await journeyAccess(request, (await params).id);
    return journeyJson({ times: await cleaningTimes(access, new URL(request.url).searchParams.get('quote')) }, 200, access.account);
  });
}

/** Choose a package and car size, or book a listed price at a free time. */
export async function POST(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const access = await journeyAccess(request, (await params).id);
    const { action, ...body } = await commandBody(request);
    if (action === 'choose') {
      await chooseCleaning(access, body);
      return journeyJson({ saved: true }, 200, access.account);
    }
    if (action !== 'book' || Object.keys(body).some(key => !['quote_id', 'starts_at', 'address'].includes(key))) throw new JourneyError('VALIDATION_FAILED');
    const booked = await bookCleaning(access, identifier(request.headers.get('idempotency-key')), body);
    kickJourneyNotifications();
    return journeyJson(booked, 200, access.account);
  });
}
