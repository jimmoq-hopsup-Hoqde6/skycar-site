import { readReportCommand } from '@/domain/care/technician-report.mjs';
import { commandBody, identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { journeyAccess } from '@/server/care/journey/repository';

export const runtime = 'nodejs';

// Only sends. Past reports are never shown here: a technician may be holding the customer's phone (D-065).
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return journeyBoundary(async () => {
    const found = await journeyAccess(request, (await params).id);
    if (found.admin) throw new JourneyError('NOT_FOUND');
    const key = identifier(request.headers.get('idempotency-key'));
    const body = await commandBody(request);
    let report;
    try { report = readReportCommand(body); } catch { throw new JourneyError('REPORT_INVALID'); }
    const { error } = await found.db.rpc('care_report_technician', {
      p_actor: found.actor, p_guest_key: found.guestKey, p_key: key, p_id: found.id, p_expert: report.expert_id, p_reason: report.reason, p_details: report.details,
    });
    if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
    return journeyJson({ saved: true }, 200, found.account);
  });
}
