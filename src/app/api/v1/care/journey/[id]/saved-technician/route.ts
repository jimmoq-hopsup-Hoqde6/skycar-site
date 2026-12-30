import { getPublicEnvironment } from '@/server/env';
import { newDevice, readDevice } from '@/server/care/saved-technicians.mjs';
import { journeyAccess } from '@/server/care/journey/repository';
import { commandBody, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';

/** Keeps, or stops keeping, the technician of this finished job. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return journeyBoundary(async () => {
    const a = await journeyAccess(request, (await params).id);
    const body = await commandBody(request);
    if (a.privilegedReviewer || body.account !== a.account) throw new JourneyError('NOT_FOUND');
    if (Object.keys(body).some(key => !['keep', 'account'].includes(key)) || typeof body.keep !== 'boolean') throw new JourneyError('VALIDATION_FAILED');
    // Without an account, the list belongs to this browser.
    let device = a.actor ? null : readDevice(request.headers.get('cookie')), cookie: string | null = null;
    if (!a.actor && !device) ({ device, cookie } = newDevice(getPublicEnvironment() !== 'demo'));
    const { error } = await a.db.rpc('care_save_technician', { p_journey: a.id, p_actor: a.actor, p_guest_key: a.guestKey, p_device: device, p_keep: body.keep });
    if (error) throw new JourneyError(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
    // A guest booking in someone's Garage: their own list follows (the database adds, this removes).
    if (a.owner && !body.keep) {
      const journey = await a.db.from('care_journeys').select('expert_id').eq('id', a.id).maybeSingle();
      const gone = journey.error ? journey : await a.db.rpc('care_forget_technician', { p_actor: a.owner, p_device: null, p_expert: journey.data?.expert_id });
      if (gone.error) throw new JourneyError('UNAVAILABLE');
    }
    const response = journeyJson({ saved: body.keep }, 200, a.account);
    if (cookie && body.keep) response.headers.append('Set-Cookie', cookie);
    return response;
  });
}
