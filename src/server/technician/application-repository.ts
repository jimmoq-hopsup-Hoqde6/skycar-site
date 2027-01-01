import 'server-only';
import { requireStaffStep } from '@/server/auth/staff-step';
import { technicianPhoneMode } from '@/server/auth/sign-in-code.mjs';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import type { TechnicianApplicationInput } from '@/features/technician/application-api';
import { applicationFault } from './application-http.mjs';

type Role = 'admin' | 'technician' | 'customer';
const APPLICANT_FIELDS = 'status,contact_name,phone,abn,business_name,description,services,postcodes,insurer,insurance_policy_number,insurance_valid_until,revision,submitted_at,decision_note';

async function account() {
  const session = await createSupabaseServerClient();
  const { data, error } = await session.auth.getUser();
  if (error || !data.user) throw applicationFault('UNAUTHENTICATED');
  const roles = await session.from('user_roles').select('role').eq('user_id', data.user.id);
  if (roles.error) throw applicationFault('UNAVAILABLE');
  return { session, actor: data.user.id, email: data.user.email ?? null, roles: new Set(roles.data.map(row => row.role as Role)), db: createSupabaseTrustedServerClient() };
}
async function staff() {
  const access = await account();
  if (!access.roles.has('admin')) throw applicationFault('FORBIDDEN');
  await requireStaffStep(access.session);
  return access;
}
function result<T>({ data, error }: { data: T; error: { code?: string; message: string } | null }): T {
  if (error) throw applicationFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return data;
}

export async function readOwnApplication() {
  const { actor, email, roles, db } = await account();
  if (roles.has('technician')) return { email, technician: true, application: null };
  if (!featureEnabled('ACCOUNTS')) throw applicationFault('ACCOUNTS_CLOSED');
  const fields = featureEnabled('CONTRACTORS') ? `${APPLICANT_FIELDS},applicant_kind` : APPLICANT_FIELDS;
  return { email, technician: false, application: result(await db.from('care_technician_applications').select(fields).eq('user_id', actor).maybeSingle()) };
}
export async function submitApplication({ applicant_kind: kind, ...payload }: TechnicianApplicationInput) {
  const { actor, db } = await account();
  if (!featureEnabled('ACCOUNTS')) throw applicationFault('ACCOUNTS_CLOSED');
  if (kind === 'contractor' && !featureEnabled('CONTRACTORS')) throw applicationFault('CONTRACTORS_CLOSED');
  const mode = technicianPhoneMode();
  if (mode !== 'off' && result(await db.rpc('care_phone_ready', { p_actor: actor, p_phone: payload.phone, p_practice: mode === 'practice' })) !== true) throw applicationFault('PHONE_NEEDS_CHECK');
  return result(await db.rpc(kind === 'contractor' ? 'care_submit_contractor_application' : 'care_submit_technician_application', { p_actor: actor, p_payload: payload }));
}
export async function listApplications() {
  const { actor, db } = await staff();
  return result(await db.rpc('care_list_technician_applications', { p_actor: actor }));
}
export async function decideApplication(input: { id: string; revision: number; decision: string; note: string | null }) {
  const { actor, db } = await staff();
  return result(await db.rpc('care_decide_technician_application', { p_actor: actor, p_id: input.id, p_revision: input.revision, p_decision: input.decision, p_note: input.note }));
}
