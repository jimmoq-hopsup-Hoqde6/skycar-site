import { customerInsurerInvoice, insurerInvoiceCommand, insurerInvoiceDownload } from '@/server/care/insurer-invoice';
import { commandBody, journeyBoundary, journeyJson } from '@/server/care/journey/http';
import { journeyAccess } from '@/server/care/journey/repository';
export const runtime = 'nodejs';
export const maxDuration = 60;
type Context = { params: Promise<{ id: string }> };

// The itemised invoice for an insurer. ?download gives the PDF.
export async function GET(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const access = await journeyAccess(request, (await params).id);
    if (new URL(request.url).searchParams.has('download')) return insurerInvoiceDownload(access);
    return journeyJson(await customerInsurerInvoice(access), 200, access.account);
  });
}
export async function POST(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const access = await journeyAccess(request, (await params).id);
    return journeyJson(await insurerInvoiceCommand(access, await commandBody(request)), 200, access.account);
  });
}
