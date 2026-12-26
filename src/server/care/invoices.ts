import 'server-only';
import { invoiceFileName, invoiceSummary, readInvoiceSettings, type InvoiceSummary } from '@/domain/care/invoice.mjs';
import { createSupabaseServerClient, type createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { JourneyError } from './journey/http';
import { dispatchInvoiceEmails } from './invoice-emails.mjs';
import { invoicePdf } from './invoice-pdf.mjs';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
type InvoiceRow = { id: string; number: number; kind: 'invoice' | 'adjustment'; journey_id: string; issued_at: string; document: Record<string, unknown>; vehicle_id: string | null; owner_user_id: string | null };
const COLUMNS = 'id,number,kind,journey_id,issued_at,document,vehicle_id,owner_user_id';

export const invoicesOn = () => readInvoiceSettings(process.env) !== null;

/** Issues every invoice and adjustment note that is due. Safe to repeat: each job and refund gets one. */
export async function issueInvoices(db: Db, limit: number) {
  const settings = readInvoiceSettings(process.env);
  if (!settings) return 0;
  const { data, error } = await db.rpc('care_issue_invoices', { p_seller: settings.seller, p_abn: settings.abn, p_gst: settings.gst, p_limit: limit });
  if (error) throw new Error('INVOICE_ISSUE_FAILED');
  return data as number;
}

/** Right after a customer signs off, so the invoice is there when their page reloads (D-023). The retry picks up a failure. */
export async function issueSignedOffInvoice(db: Db) {
  try { await issueInvoices(db, 10); } catch { console.error(JSON.stringify({ event: 'invoice_run_failed' })); }
}

export function sendInvoiceEmails(db: Db, options: Pick<Parameters<typeof dispatchInvoiceEmails>[0], 'send' | 'baseUrl' | 'limit'>) {
  return dispatchInvoiceEmails({
    ...options,
    claim: async (limit: number) => {
      const { data, error } = await db.rpc('care_claim_invoice_emails', { p_limit: limit });
      if (error) throw new Error('INVOICE_CLAIM_FAILED');
      return data ?? [];
    },
    finish: async (id: string, outcome: string, reason: string | null) => {
      const { error } = await db.rpc('care_finish_invoice_email', { p_id: id, p_outcome: outcome, p_error: reason });
      if (error) throw new Error('INVOICE_FINISH_FAILED');
    },
    log: (event: string, fields?: Record<string, unknown>) => console.error(JSON.stringify({ event, ...fields })),
  });
}

/** A booking's invoices. The caller has already checked access to it. Never blocks the booking if they can't be read. */
export async function bookingInvoices(db: Db, journeyId: string): Promise<InvoiceSummary[]> {
  const { data, error } = await db.from('care_invoices').select(COLUMNS).eq('journey_id', journeyId).order('number');
  return error ? [] : (data as InvoiceRow[]).map(invoiceSummary);
}

export async function garageInvoices(db: Db, userId: string): Promise<InvoiceSummary[]> {
  const { data, error } = await db.from('care_invoices').select(COLUMNS).eq('owner_user_id', userId).order('number', { ascending: false }).limit(200);
  if (error) throw new JourneyError('UNAVAILABLE');
  return (data as InvoiceRow[]).map(invoiceSummary);
}

/** One invoice as a PDF download, only if it belongs to `owner`: a booking the caller may open, or their own Garage. */
export async function invoiceDownload(db: Db, id: string, owner: { journey_id: string } | { owner_user_id: string }) {
  const { data, error } = await db.from('care_invoices').select(COLUMNS).eq('id', id).match(owner).maybeSingle();
  if (error) throw new JourneyError('UNAVAILABLE');
  if (!data) throw new JourneyError('NOT_FOUND');
  const invoice = data as InvoiceRow;
  return new Response(new Uint8Array(invoicePdf(invoice)), { headers: {
    'Content-Type': 'application/pdf',
    'Content-Disposition': `attachment; filename="${invoiceFileName(invoice.kind, invoice.document.gst === true, invoice.number)}"`,
    'Cache-Control': 'private, no-store', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff',
  } });
}

export async function signedInUser() {
  const { data, error } = await (await createSupabaseServerClient()).auth.getUser();
  if (error || !data.user) throw new JourneyError('UNAUTHENTICATED');
  return data.user.id;
}
