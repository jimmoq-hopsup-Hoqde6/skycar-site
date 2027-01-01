import 'server-only';
import { requireStaffStep } from '@/server/auth/staff-step';
import { featureEnabled } from '@/server/env';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { createTechnicianReportHandlers, reportsFault } from './technician-reports-http.mjs';

// The database checks the staff role every time.
async function call(name: string, args: Record<string, string> = {}) {
  if (!featureEnabled('CARE')) throw reportsFault('UNAVAILABLE');
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) throw reportsFault('UNAUTHENTICATED');
  await requireStaffStep(session);
  const { data, error } = await createSupabaseTrustedServerClient().rpc(name, { p_actor: auth.data.user.id, ...args });
  if (error) throw reportsFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return data;
}

export const technicianReports = createTechnicianReportHandlers({
  list: () => call('care_technician_reports_list'),
  close: (id: string, note: string) => call('care_technician_report_close', { p_id: id, p_note: note }),
});
