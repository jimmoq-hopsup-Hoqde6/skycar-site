import { ApiFault } from '@/server/http/api-boundary.mjs';
import { selectedTechnicianAccess } from '@/server/technician/repository';
import {
  commandBody,
  identifier,
  journeyBoundary,
  journeyJson,
  JourneyError,
} from '@/server/care/journey/http';
type Context = { params: Promise<{ id: string }> };
async function signedOff(id: string, account?: unknown) {
  const { actor, db, data } = await selectedTechnicianAccess(id).catch((error) => {
    if (error instanceof ApiFault) throw new JourneyError(error.code);
    throw error;
  });
  if (account !== undefined && account !== actor) throw new JourneyError('FORBIDDEN');
  const read = await db.rpc('care_work_confirmed', { p_journey: id, p_expert: data.profile.expert_id });
  const release = await db.rpc('care_release_snapshot', { p_journey: id });
  if (read.error || release.error) throw new JourneyError('UNAVAILABLE');
  return {
    actor,
    db,
    confirmed: read.data === true,
    amount: release.data?.released ? release.data.reserved_cents : null,
  };
}
export async function GET(_request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const id = identifier((await params).id);
    const { confirmed, amount, actor } = await signedOff(id);
    return journeyJson({ confirmed, amount }, 200, actor);
  });
}
export async function POST(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const id = identifier((await params).id),
      body = await commandBody(request);
    if (body.confirmed !== true || typeof body.account !== 'string')
      throw new JourneyError('VALIDATION_FAILED');
    const { actor, db } = await signedOff(id, body.account);
    const { error } = await db.rpc('care_confirm_expert_work', { p_journey: id, p_actor: actor });
    if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
    return journeyJson({ confirmed: true }, 200, actor);
  });
}
