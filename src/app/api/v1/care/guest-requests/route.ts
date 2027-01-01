import { guestCookie } from '@/server/care/journey/access.mjs';
import { getPublicEnvironment } from '@/server/env';
import { createHmac } from 'node:crypto';
import { after } from 'next/server';
import { requestEstimate } from '@/server/quoting/estimate';
import { saveJobEstimate } from '@/server/quoting/job-estimates.mjs';
import { savePhotoChecks } from '@/server/quoting/photo-checks';
import { sendJobToTechnicians } from '@/server/care/job-dispatch-run';
import { cleaningPricesOn, saveCleaningChoice } from '@/server/care/cleaning';
import { checkRush, saveNeeded } from '@/server/care/needed';
import type { readNeeded } from '@/domain/care/needed.mjs';
import { dispatchJobs } from '@/server/care/job-dispatch.mjs';
import { jobNeeds } from '@/domain/care/job-types.mjs';
import { readEstimateRequest } from '@/domain/quoting/estimate';
import { askSavedTechnicianFirst } from '@/server/care/saved-technicians';
import { saveGuestIntake } from '@/server/care/guest-intake.mjs';
import { garageCustomer, saveGarageIntake } from '@/server/care/garage-intake.mjs';
import { addOwnGuestBooking } from '@/server/garage/guest-bookings';
import { guestHandler } from '@/server/care/guest-http.mjs';
import { GuestError } from '@/domain/care/guest.mjs';
import { alertStaff } from '@/server/notifications/run';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { featureEnabled, requireSupabaseSecretConfig } from '@/server/env';
import { SecretConfigurationError } from '@/server/supabase/secret-config.mjs';

export const runtime = 'nodejs';
export const POST = guestHandler({
  enabled: () => featureEnabled('CARE'),
  receiptHeaders: (key: string, receipt: {id:string}) => ({'Set-Cookie':guestCookie(requireSupabaseSecretConfig().secretKey,receipt.id,key,getPublicEnvironment()!=='demo')}),
  save: async (key: string, payload: Record<string,unknown>, request: Request, photos: {bytes: Buffer; mimeType: string; hash: string}[], estimateAreas?: unknown, photoChecks?: unknown, savedTechnician?: unknown, cleaning?: unknown, other = false, vehicleId?: string, car?: Record<string,unknown>, needed?: ReturnType<typeof readNeeded>) => {
    let secretKey:string;
    try { ({secretKey}=requireSupabaseSecretConfig()); }
    catch(error) {
      if(error instanceof SecretConfigurationError) throw new GuestError('CONFIGURATION_UNAVAILABLE');
      throw new GuestError('UNAVAILABLE');
    }
    const client = createSupabaseTrustedServerClient();
    await checkRush(needed);
    const prepare = (id: string) => saveNeeded(client, id, needed);
    let receipt: {id:string}, actor: string | null = null;
    if (vehicleId) {
      const session = await createSupabaseServerClient();
      actor = await garageCustomer(session);
      receipt = await saveGarageIntake({session,client,actor,key,vehicleId,payload,photos,prepare});
    } else {
      // Vercel owns this header. Never retain raw network addresses in the queue.
      const address = request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim();
      if (!address) throw new GuestError('UNAVAILABLE');
      const fingerprint = createHmac('sha256',secretKey).update(address).digest('hex');
      receipt = await saveGuestIntake({client,key,payload,fingerprint,photos,other,car:featureEnabled('ACCOUNTS') ? car : null,prepare});
      await addOwnGuestBooking(client,request.headers.get('cookie'),receipt.id);
    }
    await askSavedTechnicianFirst(request, receipt.id, savedTechnician, client);
    // Listed prices should be there when the customer opens their booking, so they don't wait for the work below.
    if (cleaning !== undefined && payload.service === 'cleaning' && cleaningPricesOn()) {
      try {
        await saveCleaningChoice(client, { p_journey: receipt.id, p_actor: actor, p_guest_key: actor ? null : key }, cleaning);
        await dispatchJobs({ db: client, id: receipt.id, limit: 1, listPrices: true });
      } catch { console.error(JSON.stringify({ event: 'cleaning_choice_not_saved', id: receipt.id })); }
    }
    alertStaff('new_request',receipt.id,key);
    // After the reply, so a slow quoting service never holds up the customer's confirmation.
    // The estimate comes first: technicians should find it on the job when they open it.
    after(async () => {
      let needs: string[] | null = null;
      if (estimateAreas !== undefined && payload.service === 'repair') {
        // Worked out here, not from the estimate, so matching still works when no estimate is available.
        try { needs = jobNeeds(readEstimateRequest({ areas: estimateAreas }).areas); } catch { /* unreadable areas: any repair technician can look */ }
        await saveJobEstimate({ db: client, requestId: receipt.id, areas: estimateAreas, requestEstimate });
      }
      if (payload.service === 'repair') await savePhotoChecks({ db: client, requestId: receipt.id, photos, seals: photoChecks, secret: process.env.QUOTING_SERVICE_KEY });
      await sendJobToTechnicians(receipt.id, needs);
    });
    return receipt;
  },
});
