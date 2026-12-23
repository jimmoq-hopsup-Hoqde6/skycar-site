import { featureEnabled } from '@/server/env';
import { savedOwner } from '@/server/care/saved-technicians';
import { commandBody, identifier, journeyBoundary, journeyJson, JourneyError } from '@/server/care/journey/http';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';

/** The customer's saved technicians. With a service and postcode it also says who could take that job. */
export async function GET(request: Request) {
  return journeyBoundary(async () => {
    if (!featureEnabled('CARE')) throw new JourneyError('UNAVAILABLE');
    const query = new URL(request.url).searchParams, service = query.get('service'), postcode = query.get('postcode');
    if ((service !== null && !['repair', 'cleaning'].includes(service)) || (postcode !== null && !/^\d{4}$/.test(postcode)))
      throw new JourneyError('VALIDATION_FAILED');
    const { actor, device } = await savedOwner(request);
    if (!actor && !device) return journeyJson({ technicians: [] });
    const { data, error } = await createSupabaseTrustedServerClient().rpc('care_saved_technician_list',
      { p_actor: actor, p_device: device, p_service: service, p_postcode: postcode });
    if (error || !Array.isArray(data)) throw new JourneyError('UNAVAILABLE');
    return journeyJson({ technicians: data });
  });
}

/** Takes one technician off the list. */
export async function DELETE(request: Request) {
  return journeyBoundary(async () => {
    if (!featureEnabled('CARE')) throw new JourneyError('UNAVAILABLE');
    const expert = identifier((await commandBody(request)).expert_id);
    const { actor, device } = await savedOwner(request);
    if (actor || device) {
      const { error } = await createSupabaseTrustedServerClient().rpc('care_forget_technician', { p_actor: actor, p_device: device, p_expert: expert });
      if (error) throw new JourneyError('UNAVAILABLE');
    }
    return journeyJson({ removed: true });
  });
}
