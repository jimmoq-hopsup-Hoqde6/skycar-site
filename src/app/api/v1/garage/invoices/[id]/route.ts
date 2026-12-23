import { invoiceDownload, signedInUser } from '@/server/care/invoices';
import { identifier, journeyBoundary, JourneyError } from '@/server/care/journey/http';
import { featureEnabled } from '@/server/env';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
export const runtime = 'nodejs';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  return journeyBoundary(async () => {
    if (!featureEnabled('CARE')) throw new JourneyError('UNAVAILABLE');
    const user = await signedInUser();
    return invoiceDownload(createSupabaseTrustedServerClient(), identifier((await params).id), { owner_user_id: user });
  });
}
