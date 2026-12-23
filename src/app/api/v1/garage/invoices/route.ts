import { garageInvoices, invoicesOn, signedInUser } from '@/server/care/invoices';
import { journeyBoundary, journeyJson } from '@/server/care/journey/http';
import { featureEnabled } from '@/server/env';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return journeyBoundary(async () => {
    if (!featureEnabled('CARE')) return journeyJson({ on: false, invoices: [] });
    const user = await signedInUser(), on = invoicesOn();
    // Invoices already issued stay available if new ones are switched off.
    const invoices = await garageInvoices(createSupabaseTrustedServerClient(), user).catch(error => { if (on) throw error; return []; });
    return journeyJson({ on, invoices }, 200, user);
  });
}
