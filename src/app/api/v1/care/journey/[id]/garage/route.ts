import { randomUUID } from 'node:crypto';
import { signedInUser } from '@/server/care/invoices';
import { commandBody, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { journeyAccess } from '@/server/care/journey/repository';
import { answerGuestBooking } from '@/server/garage/guest-bookings.mjs';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// A booking goes into the Garage without a question only from the phone that sent it: this needs that phone's private cookie
// (docs/GUEST_GARAGE.md). The database still compares the confirmed email.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return journeyBoundary(async () => {
    const access = await journeyAccess(request, (await params).id), body = await commandBody(request), user = await signedInUser();
    if (access.kind !== 'guest' || access.admin || body.account !== user) throw new JourneyError('NOT_FOUND');
    if (Object.keys(body).length !== 1) throw new JourneyError('VALIDATION_FAILED');
    try { await answerGuestBooking({ session: await createSupabaseServerClient(), trusted: createSupabaseTrustedServerClient(), userId: user, id: access.id, mine: true, requestId: randomUUID() }); }
    catch (error) { throw new JourneyError((error as { code?: string }).code ?? 'UNAVAILABLE'); }
    return journeyJson({ saved: true }, 200, user);
  });
}
