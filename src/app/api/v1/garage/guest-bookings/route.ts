import { randomUUID } from 'node:crypto';
import { signedInUser } from '@/server/care/invoices';
import { commandBody, identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { featureEnabled } from '@/server/env';
import { garageGuestBookings } from '@/server/garage/guest-bookings';
import { answerGuestBooking } from '@/server/garage/guest-bookings.mjs';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Bookings sent without an account, for the signed-in person whose confirmed email is on them (docs/GUEST_GARAGE.md).
async function boundary(action: () => Promise<Response>) {
  return journeyBoundary(async () => {
    try { return await action(); }
    catch (error) { throw error instanceof JourneyError ? error : new JourneyError((error as { code?: string }).code ?? 'UNAVAILABLE'); }
  });
}

export async function GET() {
  return boundary(async () => {
    if (!featureEnabled('CARE')) return journeyJson({ waiting: [], added: [] });
    const user = await signedInUser();
    return journeyJson(await garageGuestBookings(createSupabaseTrustedServerClient(), user), 200, user);
  });
}

export async function POST(request: Request) {
  return boundary(async () => {
    if (!featureEnabled('CARE')) throw new JourneyError('UNAVAILABLE');
    const body = await commandBody(request), user = await signedInUser();
    if (Object.keys(body).some(key => !['id', 'mine', 'account'].includes(key)) || typeof body.mine !== 'boolean') throw new JourneyError('VALIDATION_FAILED');
    // The page was opened by someone else who has since signed out.
    if (body.account !== user) throw new JourneyError('NOT_FOUND');
    await answerGuestBooking({ session: await createSupabaseServerClient(), trusted: createSupabaseTrustedServerClient(), userId: user, id: identifier(body.id), mine: body.mine, requestId: randomUUID() });
    return journeyJson({ saved: true }, 200, user);
  });
}
