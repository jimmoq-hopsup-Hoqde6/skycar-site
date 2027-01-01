import 'server-only';
// Itemised invoices for an insurer, or whoever pays the customer back (docs/INVOICES.md). Callers check access first.
import { insurerFileName, readInsurerDetails, readInsurerInvoice, readPriceSplit, readSplitRequest, type SplitItem, type SplitLine } from '@/domain/care/insurer-invoice.mjs';
import { areaName, UNSURE_PANEL } from '@/domain/quoting/panels';
import { featureEnabled } from '@/server/env';
import { isSendableEmail } from '@/server/notifications/email-sender.mjs';
import { customerEmail, emailCustomerNow, emailNotificationsEnabled, emailSender, emailTechnicianNow } from '@/server/notifications/run';
import type { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { JourneyError, identifier } from './journey/http';
import { journeyPhoto, photoManifest, type JourneyAccess, type PhotoSet } from './journey/repository';
import { renderInsurerEmail } from './insurer-invoice-email.mjs';
import { insurerInvoicePdf } from './insurer-invoice-pdf.mjs';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
type Area = { panel: string; parts: string[]; damage: string };
type Row = {
  invoice: { number: number; document: Record<string, unknown> }; lines: SplitLine[]; claim_number: string | null; registration: string | null;
  split_asked_at: string | null; split: SplitItem[] | null; split_at: string | null; split_version: number; areas: Area[]; repairer: string;
  sends: { email: string; status: 'sending' | 'sent' | 'failed'; created_at: string }[];
};
const CODES = new Set(['NOT_FOUND', 'VALIDATION_FAILED', 'INVALID_TRANSITION', 'IDEMPOTENCY_CONFLICT', 'SPLIT_TOTAL', 'SEND_LIMIT']);

async function rpc<T>(db: Db, name: string, values: Record<string, unknown>) {
  const { data, error } = await db.rpc(name, values);
  if (error) throw new JourneyError(error.code === 'P0001' && CODES.has(error.message) ? error.message : 'UNAVAILABLE');
  return data as T;
}
function valid<T>(read: () => T) { try { return read(); } catch { throw new JourneyError('VALIDATION_FAILED'); } }

const readRow = (db: Db, id: string) => rpc<Row | null>(db, 'care_insurer_invoice', { p_journey: id });
export const invoiceSendingOn = () => featureEnabled('INVOICE_SENDING') && emailNotificationsEnabled();

/** The damaged areas in words, such as "Right front guard (dent)". */
const damageNames = (areas: Area[]) => [...new Set(areas.filter(area => area.panel !== UNSURE_PANEL)
  .map(area => `${areaName(area.panel, area.parts)}${area.damage === 'unsure' ? '' : ` (${area.damage})`}`))];

export async function customerInsurerInvoice({ db, id, admin }: JourneyAccess) {
  const row = await readRow(db, id);
  if (!row) return null;
  const replyTo = invoiceSendingOn() && !admin ? await customerEmail(db, id) : null;
  return readInsurerInvoice({
    number: row.invoice.number, claim_number: row.claim_number, registration: row.registration,
    can_split: row.lines.every(line => line.technician_price_cents !== null), split_asked_at: row.split_asked_at, split_at: row.split_at,
    technician: row.repairer, can_send: isSendableEmail(replyTo), reply_to: replyTo ?? null, sends: row.sends,
  });
}

/** Before photos are the technician's own, or the customer's if the job has none. */
async function photoGroups(access: JourneyAccess) {
  const load = async (set: PhotoSet) => Promise.all((await photoManifest(access, set)).slice(0, 3).map(async photo => (await journeyPhoto(access, photo.slot, set)).bytes));
  const [arrival, after] = await Promise.all([load('arrival'), load('completion')]);
  return [{ title: 'Before', photos: arrival.length ? arrival : await load('request') }, { title: 'After', photos: after }];
}

async function documentFor(access: JourneyAccess) {
  const row = await readRow(access.db, access.id);
  if (!row) throw new JourneyError('NOT_FOUND');
  const [card, groups] = await Promise.all([access.db.rpc('care_booked_technician_card', { p_journey: access.id }), photoGroups(access)]);
  if (card.error) throw new JourneyError('UNAVAILABLE');
  return { groups, input: { invoice: row.invoice, claim_number: row.claim_number, registration: row.registration, split: row.split, split_at: row.split_at,
    split_version: row.split_version, repairer: { name: row.repairer, abn: (card.data?.abn ?? null) as string | null }, damage: damageNames(row.areas) } };
}

export async function insurerInvoiceDownload(access: JourneyAccess) {
  const { input, groups } = await documentFor(access);
  return new Response(new Uint8Array(insurerInvoicePdf(input, groups)), { headers: {
    'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${insurerFileName(input.invoice.number)}"`,
    'Cache-Control': 'private, no-store', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff',
  } });
}

/** Only the customer: staff can look, and never send a customer's papers to anyone. */
export async function insurerInvoiceCommand(access: JourneyAccess, { action, ...payload }: Record<string, unknown>) {
  const { db, id } = access;
  if (access.admin) throw new JourneyError('FORBIDDEN');
  if (action === 'details') {
    const details = valid(() => readInsurerDetails(payload));
    await rpc(db, 'care_insurer_details', { p_journey: id, p_claim: details.claim_number, p_registration: details.registration });
  } else if (action === 'ask_split') {
    if (await rpc<boolean>(db, 'care_insurer_split_ask', { p_journey: id })) emailTechnicianNow(db, 'split_wanted_technician', id, id);
  } else if (action === 'send') await sendInsurerInvoice(access, identifier(payload.id), payload.email);
  else throw new JourneyError('VALIDATION_FAILED');
  return customerInsurerInvoice(access);
}

async function sendInsurerInvoice(access: JourneyAccess, key: string, address: unknown) {
  if (!invoiceSendingOn()) throw new JourneyError('INVALID_TRANSITION');
  const to = typeof address === 'string' ? address.trim().toLowerCase() : '', replyTo = await customerEmail(access.db, access.id);
  if (!isSendableEmail(to)) throw new JourneyError('VALIDATION_FAILED');
  if (!replyTo || !isSendableEmail(replyTo)) throw new JourneyError('UNAVAILABLE');
  const document = await documentFor(access);
  if (await rpc<string>(access.db, 'care_insurer_send_begin', { p_id: key, p_journey: access.id, p_email: to }) === 'sent') return;
  let outcome = 'failed';
  try {
    ({ outcome } = await emailSender(20000)({ to, ...renderInsurerEmail({ ...document, replyTo, baseUrl: process.env.SKYCAR_PUBLIC_URL ?? '' }), idempotencyKey: `skycar-insurer-invoice-${key}` }));
  } catch { /* recorded below */ }
  try { await rpc(access.db, 'care_insurer_send_finish', { p_id: key, p_sent: outcome === 'sent' }); } catch { console.error(JSON.stringify({ event: 'insurer_invoice_finish_failed', journey_id: access.id })); }
  if (outcome !== 'sent') {
    console.error(JSON.stringify({ event: 'insurer_invoice_not_sent', journey_id: access.id, outcome }));
    throw new JourneyError('EMAIL_NOT_SENT');
  }
}

/** What the technician on the job is asked for. Never the claim number, the number plate or who the invoice goes to. */
export async function splitRequest(db: Db, id: string) {
  const row = await readRow(db, id);
  return readSplitRequest(row?.split_asked_at ? { lines: row.lines, split: row.split, split_at: row.split_at, suggestions: damageNames(row.areas) } : null);
}

export async function saveSplit(db: Db, id: string, actor: string, body: Record<string, unknown>) {
  const split = valid(() => readPriceSplit(body.split));
  const version = await rpc<number>(db, 'care_insurer_split_save', { p_actor: actor, p_journey: id, p_split: split });
  emailCustomerNow(db, 'split_ready', id, `${id}-${version}`);
  return splitRequest(db, id);
}
