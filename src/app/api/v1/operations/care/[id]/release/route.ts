import { operationsAccess } from '@/server/care/journey/repository';
import {
  commandBody,
  identifier,
  journeyBoundary,
  journeyJson,
  JourneyError,
} from '@/server/care/journey/http';
import { getPublicEnvironment } from '@/server/env';
import { stripe } from '@/server/payments/stripe';
import {
  releaseSummary,
  releaseToTechnician,
  verifyRecipient,
  ReleaseError,
} from '@/server/payments/release.mjs';

type Context = { params: Promise<{ id: string }> };
async function context(params: Context['params']) {
  const { db, actor } = await operationsAccess();
  const id = identifier((await params).id);
  async function rpc(name: string, args: Record<string, unknown>) {
    const { error, data } = await db.rpc(name, args);
    if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
    return data;
  }
  const s = await rpc('care_release_snapshot', { p_journey: id });
  return { s, actor, id, rpc };
}
export async function GET(_request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const { s, actor } = await context(params);
    return journeyJson(releaseSummary(s), 200, actor);
  });
}
export async function POST(request: Request, { params }: Context) {
  return journeyBoundary(async () => {
    const body = await commandBody(request);
    const { s, actor, id, rpc } = await context(params);
    if (body.operator !== actor) throw new JourneyError('FORBIDDEN');
    if (!s || getPublicEnvironment() === 'production' || s.test_mode !== true)
      throw new JourneyError('RELEASE_BLOCKED');
    const args = { p_actor: actor, p_journey: id };
    try {
      if (
        body.action === 'setup' &&
        typeof body.destination === 'string' &&
        typeof body.gst === 'boolean' &&
        body.expert_id === s.expert_id
      ) {
        await verifyRecipient(stripe, body.destination, s.expert_id);
        await rpc('care_set_payout_profile', {
          p_actor: actor,
          p_expert: s.expert_id,
          p_destination: body.destination,
          p_gst: body.gst,
        });
      } else if (
        body.action === 'issue' &&
        typeof body.reason === 'string' &&
        typeof body.open === 'boolean'
      ) {
        await rpc('care_operator_job_issue', {
          ...args,
          p_open: body.open,
          p_reason: body.reason,
          p_issue: body.issue_id == null ? null : identifier(body.issue_id),
        });
      } else if (body.action === 'release') {
        await releaseToTechnician({
          s,
          confirmation: body,
          stripe,
          prepare: (charge: string, amount: number) =>
            rpc('care_prepare_release', { ...args, p_expected: s, p_charge: charge, p_cents: amount }),
          finish: (transfer: string) =>
            rpc('care_finish_release', { ...args, p_payment: s.payment_id, p_transfer: transfer }),
        });
      } else throw new JourneyError('VALIDATION_FAILED');
    } catch (error) {
      if (error instanceof ReleaseError) throw new JourneyError(error.message);
      throw error;
    }
    return journeyJson(releaseSummary(await rpc('care_release_snapshot', { p_journey: id })), 200, actor);
  });
}
