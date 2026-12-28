import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { requireStaffStep } from '@/server/auth/staff-step';
import { businessFault } from './account-http.mjs';

const OWNER_FIELDS = 'status,kind,business_name,abn,contact_name,phone,revision,submitted_at,decision_note';

async function account(role: 'customer' | 'admin') {
  const session = await createSupabaseServerClient();
  const { data, error } = await session.auth.getUser();
  if (error || !data.user) throw businessFault('UNAUTHENTICATED');
  const roles = await session.from('user_roles').select('role').eq('user_id', data.user.id);
  if (roles.error) throw businessFault('UNAVAILABLE');
  if (!roles.data.some(row => row.role === role)) throw businessFault('FORBIDDEN');
  if (role === 'admin') await requireStaffStep(session);
  return { actor: data.user.id, email: data.user.email ?? null, db: createSupabaseTrustedServerClient() };
}
function result<T>({ data, error }: { data: T; error: { code?: string; message: string } | null }): T {
  if (error) throw businessFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return data;
}

export async function readOwnBusiness() {
  const { actor, email, db } = await account('customer');
  return { email, business: result(await db.from('business_accounts').select(OWNER_FIELDS).eq('user_id', actor).maybeSingle()) };
}
export async function submitBusiness(payload: unknown) {
  const { actor, db } = await account('customer');
  return result(await db.rpc('business_submit_account', { p_actor: actor, p_payload: payload }));
}
export async function listBusinesses() {
  const { actor, db } = await account('admin');
  return result(await db.rpc('business_list_accounts', { p_actor: actor }));
}
export async function decideBusiness(input: { id: string; revision: number; decision: string; note: string | null }) {
  const { actor, db } = await account('admin');
  return result(await db.rpc('business_decide_account', { p_actor: actor, p_id: input.id, p_revision: input.revision, p_decision: input.decision, p_note: input.note }));
}

/** The approved business behind a request, for staff. A failed read never hides the request itself. */
export async function businessForRequest(db: SupabaseClient, requestId: string) {
  if (!featureEnabled('BUSINESS')) return null;
  const request = await db.from('care_requests').select('customer_id').eq('id', requestId).maybeSingle();
  if (!request.data) return null;
  const business = await db.from('business_accounts').select('business_name,kind').eq('user_id', request.data.customer_id).eq('status', 'approved').maybeSingle();
  return business.data ?? null;
}
