import 'server-only';
// Someone else is paying (docs/PAYER_LINKS.md). Their payment is the booking's own payment: same checkout, same held money.
import { randomBytes } from 'node:crypto';
import { isPayerToken, payerLinksOn, payerName, readPayer, readPayerView } from '@/domain/care/payer-link.mjs';
import { expireCheckoutSession, retrieveCheckoutSession } from '@/server/payments/stripe';
import { paidCareCheckout } from '@/server/payments/stripe-core.mjs';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { JourneyError } from './journey/http';
import { openCareCheckout, recordPaidCheckout, settleEarlierCheckout } from './journey/payments';
import type { JourneyAccess } from './journey/repository';

type Db = ReturnType<typeof createSupabaseTrustedServerClient>;
const ERRORS = new Set(['NOT_FOUND', 'INVALID_TRANSITION', 'PAYER_TOO_LATE', 'PAYER_LIMIT', 'PAYER_LINK_UNKNOWN', 'PAYER_LINK_CLOSED']);
async function call(db: Db, name: string, values: Record<string, unknown>) {
  const { data, error } = await db.rpc(name, values);
  if (error) throw new JourneyError(ERRORS.has(error.message) ? error.message : 'UNAVAILABLE');
  return data;
}

/** For the customer's own booking page. Staff see who pays, never the link. */
export async function payerLinkState(access: Pick<JourneyAccess, 'db' | 'id' | 'admin'>) {
  const { data, error } = await access.db.rpc('care_payer_link_state', { p_journey: access.id });
  const payer = error ? null : readPayer(data);
  return payer && access.admin ? { ...payer, token: null } : payer;
}

/** The caller has checked that this is the customer's booking. */
export async function createPayerLink(access: JourneyAccess, body: Record<string, unknown>) {
  if (access.admin) throw new JourneyError('FORBIDDEN');
  if (!payerLinksOn(process.env)) throw new JourneyError('INVALID_TRANSITION');
  const name = payerName(body.name);
  if (!name) throw new JourneyError('PAYER_NAME');
  await call(access.db, 'care_payer_link_create', { p_journey: access.id, p_name: name, p_token: randomBytes(32).toString('hex') });
  return { saved: true };
}

/** The customer pays after all. If the other person has just paid, that payment counts instead. */
export async function endPayerLink(access: JourneyAccess) {
  if (access.admin) throw new JourneyError('FORBIDDEN');
  const session = await call(access.db, 'care_payer_link_end', { p_journey: access.id }) as string | null;
  if (session) await settleEarlierCheckout(access.db, session);
  return { saved: true };
}

const trusted = () => createSupabaseTrustedServerClient();
function token(value: unknown) {
  if (!isPayerToken(value)) throw new JourneyError('PAYER_LINK_UNKNOWN');
  return value;
}

// From here on: for whoever holds the link. They aren't signed in, and only ever reach this one booking's payment.
export async function viewPayerLink(value: unknown) {
  const view = await call(trusted(), 'care_payer_link_view', { p_token: token(value) });
  if (!view) throw new JourneyError('PAYER_LINK_UNKNOWN');
  return readPayerView(view);
}

export async function payerCheckout(value: unknown, appOrigin: string) {
  const db = trusted(), link = token(value);
  const job = await call(db, 'care_payer_link_open', { p_token: link }) as { journey_id: string; service: string; vehicle: string };
  const opened = await openCareCheckout(db, { id: job.journey_id, service: job.service, vehicle: job.vehicle }, `${appOrigin}/pay?checkout_session={CHECKOUT_SESSION_ID}`);
  if (!opened.session_id) return { status: opened.status };
  try { await call(db, 'care_payer_link_session', { p_token: link, p_session: opened.session_id }); }
  catch (error) { await expireCheckoutSession(opened.session_id); throw error; }
  return { status: opened.status, client_secret: opened.client_secret };
}

/** Back from Stripe. Returns the link's token too, so the page can show the booking again. */
export async function confirmPayerReturn(sessionId: string) {
  if (!/^cs_(test|live)_[A-Za-z0-9]{1,250}$/.test(sessionId)) throw new JourneyError('PAYER_LINK_UNKNOWN');
  const db = trusted(), link = await call(db, 'care_payer_link_by_session', { p_session: sessionId }) as string | null;
  if (!link) throw new JourneyError('PAYER_LINK_UNKNOWN');
  let session;
  try { session = await retrieveCheckoutSession(sessionId); } catch { throw new JourneyError('UNAVAILABLE'); }
  const paid = paidCareCheckout(session);
  if (!paid) return { status: 'not_paid' as const, token: link };
  return { status: await recordPaidCheckout(db, paid) === 'held' ? 'paid' as const : 'needs_review' as const, token: link };
}
