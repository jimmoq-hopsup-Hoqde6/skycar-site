// Problems with completed work (#183): operations marks a fix visit or support ticket resolved.
// The list itself is part of GET /api/v1/operations/care.
import { operationsAccess } from '@/server/care/journey/repository';
import { journeyBoundary, journeyJson, commandBody, identifier, JourneyError } from '@/server/care/journey/http';
import { isTrustedWriteOrigin } from '@/server/http/request-origin.mjs';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  return journeyBoundary(async () => {
    if (!isTrustedWriteOrigin(request)) throw new JourneyError('FORBIDDEN');
    const { db, actor } = await operationsAccess();
    const body = await commandBody(request);
    if (Object.keys(body).some(k => !['id', 'note'].includes(k)) || typeof body.note !== 'string') throw new JourneyError('VALIDATION_FAILED');
    const result = await db.rpc('care_completion_followup_resolve', { p_actor: actor, p_id: identifier(body.id), p_note: body.note });
    if (result.error) throw new JourneyError(result.error.code === 'P0001' ? result.error.message : 'UNAVAILABLE');
    return journeyJson({ status: result.data }, 200, actor);
  });
}
