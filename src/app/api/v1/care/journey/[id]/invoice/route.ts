import { invoiceDownload, signedInUser } from '@/server/care/invoices';
import { commandBody, identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { journeyAccess } from '@/server/care/journey/repository';
export const runtime = 'nodejs';
type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const access = await journeyAccess(request, (await params).id);
    return invoiceDownload(access.db, identifier(new URL(request.url).searchParams.get('invoice')), { journey_id: access.id });
  });
}

// Keep a guest booking's invoice in the Garage of whoever is signed in. They need this browser's access to the booking too.
export async function POST(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const access = await journeyAccess(request, (await params).id);
    if (Object.keys(await commandBody(request)).length) throw new JourneyError('VALIDATION_FAILED');
    if (access.kind !== 'guest' || access.admin) throw new JourneyError('INVALID_TRANSITION');
    const { error } = await access.db.rpc('care_invoice_save', { p_journey: access.id, p_user: await signedInUser() });
    if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
    return journeyJson({ saved: true }, 200, access.account);
  });
}
