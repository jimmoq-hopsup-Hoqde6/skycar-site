import { GuestError, guestInput, guestKey, guestReceipt } from '../../domain/care/guest.mjs';
import { MAX_OTHER_PHOTOS, readGuestPhotos } from './guest-photos.mjs';
import { readNeeded } from '../../domain/care/needed.mjs';
import { readGuestCar } from '../garage/guest-bookings.mjs';
import { isTrustedWriteOrigin } from '../http/request-origin.mjs';
import { UNSURE_PANEL } from '../../domain/quoting/panels.ts';
import { MAX_REPAIR_PHOTOS, readPhotoGroups, photoSlots } from '../../domain/quoting/repair-photos.ts';
const replies = {
  VALIDATION_FAILED: [400,'Check your contact, vehicle and service details.'],
  CSRF_FAILED: [403,'Submit this request from Skycar.'],
  // Only a booking for a Garage car. The form then offers to send it without the account.
  UNAUTHENTICATED: [401,'You’ve been signed out, so we can’t save this to your Garage. Add your email and send it without signing in.'],
  FORBIDDEN: [403,'This login can’t book with a Garage car. Add your email and send it without your Garage.'],
  NOT_FOUND: [404,'This car isn’t in your Garage any more. Add your email and send it without your Garage.'],
  PAYLOAD_TOO_LARGE: [413,'Your photos and details are too large. Try smaller images.'],
  UNSUPPORTED_MEDIA_TYPE: [415,'Use JSON or a photo upload.'],
  OUT_OF_AREA: [422,'Skycar does not cover that postcode yet. Nothing was submitted.'],
  COVERAGE_UNAVAILABLE: [503,"We can't check your service area right now. Nothing was submitted. Please try again in a moment."],
  RUSH_CHANGED: [409,'The 24-hour service has changed. Nothing was sent. Open this page again, or choose another time and send it.'],
  RATE_LIMITED: [429,'Too many requests. Please try again later.'],
  IDEMPOTENCY_CONFLICT: [409,'This request key was already used for different details.'],
  UNAVAILABLE: [503,'Guest requests are temporarily unavailable. Your request has not been confirmed.'],
  CONFIGURATION_UNAVAILABLE: [503,'Service requests are unavailable right now. Nothing was saved. Please try again later.'],
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const json = (body,status) => Response.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
function failure(error,event) {
  const code = error instanceof GuestError && error.code in replies ? error.code : 'UNAVAILABLE';
  const [status,message] = replies[code];
  if (status>=500) console.error(JSON.stringify({event,code}));
  return json({error:{code,message,retryable:status===503 && !['CONFIGURATION_UNAVAILABLE','COVERAGE_UNAVAILABLE'].includes(code)}},status);
}
function receiptReply(receipt,status,headers) {
  const response=json({data:receipt},status);
  for(const [name,value] of Object.entries(headers)) response.headers.set(name,String(value));
  return response;
}
/**
 * Tells a phone that lost the answer whether its request was saved: the receipt, or null when it wasn't.
 * @param {{enabled:()=>boolean,find:(key:string,photos:number)=>Promise<any>,complete?:(id:string)=>Promise<boolean>,findAccount?:(key:string,photos:number)=>Promise<any>,receiptHeaders:(key:string,receipt:any)=>Record<string,string>}} deps
 */
export function guestStatusHandler({enabled, find, findAccount, complete, receiptHeaders}) {
  return async request => {
    try {
      if (!enabled()) throw new GuestError('UNAVAILABLE');
      if (!isTrustedWriteOrigin(request)) throw new GuestError('CSRF_FAILED');
      const key = guestKey(request.headers.get('idempotency-key')), photos = Number(new URL(request.url).searchParams.get('photos') ?? 0);
      if (!Number.isInteger(photos) || photos < 0 || photos > MAX_REPAIR_PHOTOS) throw new GuestError('VALIDATION_FAILED');
      const receipt = await find(key,photos);
      // `needed=1`: it isn't completely saved until when the customer needs it is saved too, so the phone sends it again.
      const ready = async found => found && new URL(request.url).searchParams.has('needed') && complete && !await complete(found.id) ? null : found;
      if (receipt) return await ready(receipt) ? receiptReply(receipt,200,receiptHeaders(key,receipt)) : json({data:null},200);
      return json({data:await ready(await findAccount?.(key,photos)) ?? null},200);
    } catch(error) { return failure(error,'guest_status_failed'); }
  };
}
export function guestHandler({enabled, save, receiptHeaders = (key,receipt) => { void key; void receipt; return {}; }}) {
  return async request => {
    try {
      if (!enabled()) throw new GuestError('UNAVAILABLE');
      if (!isTrustedWriteOrigin(request)) throw new GuestError('CSRF_FAILED');
      const contentType = request.headers.get('content-type')?.split(';')[0].trim();
      const multipart = contentType === 'multipart/form-data';
      if (!multipart && contentType !== 'application/json') throw new GuestError('UNSUPPORTED_MEDIA_TYPE');
      const reader = request.body?.getReader();
      if (!reader) throw new GuestError('VALIDATION_FAILED');
      let bytes = new Uint8Array();
      try {
        while (true) {
          const {done,value} = await reader.read(); if (done) break;
          if (bytes.length + value.length > (multipart ? 2_800_000 : 40_960)) { await reader.cancel(); throw new GuestError('PAYLOAD_TOO_LARGE'); }
          const next = new Uint8Array(bytes.length + value.length); next.set(bytes); next.set(value,bytes.length); bytes = next;
        }
      } finally { reader.releaseLock(); }
      let input, photos = [];
      try {
        if (multipart) {
          const data = await new Response(bytes, {headers:{'Content-Type':request.headers.get('content-type')}}).formData();
          if ([...data.keys()].some(key => !['details','photos'].includes(key)) || data.getAll('details').length !== 1 || typeof data.get('details') !== 'string') throw new GuestError('VALIDATION_FAILED');
          input = JSON.parse(data.get('details'));
          const files = data.getAll('photos');
          if (input && Object.hasOwn(input, 'photo_groups')) {
            if (input.service !== 'repair') throw new GuestError('VALIDATION_FAILED');
            const groups = readPhotoGroups(input.photo_groups, files.length);
            // With a panel the customer isn't sure of, a technician prices the whole job, so there is nothing to estimate.
            if (groups.some(g => g.panel === UNSURE_PANEL) ? input.estimate_areas !== undefined : !Array.isArray(input.estimate_areas) || groups.length !== input.estimate_areas.length ||
              groups.some((g,i) => g.panel !== input.estimate_areas[i]?.panel || g.views.length !== input.estimate_areas[i]?.photos))
              throw new GuestError('VALIDATION_FAILED');
            const layout = photoSlots(groups);
            photos = (await readGuestPhotos(files, MAX_REPAIR_PHOTOS)).map((photo, i) => ({ ...photo, repair: layout[i] }));
            delete input.photo_groups;
          } else photos = await readGuestPhotos(files, input?.other === 'yes' ? MAX_OTHER_PHOTOS : undefined);
        } else input = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
      }
      catch { throw new GuestError('VALIDATION_FAILED'); }
      const key = guestKey(request.headers.get('idempotency-key'));
      // Damage selected on the quote screen, the check of its photos and the cleaning package travel beside the request details and are checked where they are used (#203).
      let estimateAreas, photoChecks, savedTechnician, cleaning, other, vehicleId, car, needed;
      if (input && typeof input === 'object' && !Array.isArray(input)) ({ estimate_areas: estimateAreas, photo_checks: photoChecks, saved_technician: savedTechnician, cleaning, other, vehicle_id: vehicleId, car, needed, ...input } = input);
      // A car from the customer's Garage: the booking is saved to their account (docs/ONE_BOOKING_FLOW.md).
      if (vehicleId !== undefined && (other !== undefined || typeof vehicleId !== 'string' || !UUID.test(vehicleId))) throw new GuestError('VALIDATION_FAILED');
      // Anything that isn't a car (docs/OTHER_JOBS.md): technicians price it from the photos, so at least one is needed.
      if (other !== undefined && (other !== 'yes' || input.service !== 'repair' || !photos.length || estimateAreas !== undefined)) throw new GuestError('VALIDATION_FAILED');
      // The scanned car, for the Garage of someone who books without an account (docs/GUEST_GARAGE.md). Technicians never see it.
      const guestCar = vehicleId === undefined && other === undefined && car !== undefined ? readGuestCar(car) : null;
      // When the customer needs it (docs/RUSH_SERVICE.md). The 24-hour service is for repairs.
      let timing;
      if (needed !== undefined) {
        try { timing = readNeeded(needed, Date.now()); } catch { throw new GuestError('VALIDATION_FAILED'); }
        if (timing.window === 'rush' && input.service !== 'repair') throw new GuestError('VALIDATION_FAILED');
      }
      const last = [vehicleId?.toLowerCase(), guestCar ?? undefined, timing];
      while (last.length && last.at(-1) === undefined) last.pop();
      const receipt = guestReceipt(await save(key,guestInput(input,{account:vehicleId !== undefined}),request,photos,estimateAreas,photoChecks,savedTechnician,cleaning,other === 'yes',...last));
      return receiptReply(receipt,201,vehicleId === undefined ? receiptHeaders(key,receipt) : {});
    } catch(error) { return failure(error,'guest_request_failed'); }
  };
}
