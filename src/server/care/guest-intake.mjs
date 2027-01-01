import { GuestError, guestReceipt } from '../../domain/care/guest.mjs';
import { keepGuestCar } from '../garage/guest-bookings.mjs';
import { saveGuestIntakePhotos } from './journey/photo-service.mjs';

// Database decisions that are safe to show the customer. OUT_OF_AREA and COVERAGE_UNAVAILABLE come
// from care_submit_guest_request's service-area check (migration 20261101160000).
export const GUEST_DB_ERRORS = ['RATE_LIMITED', 'IDEMPOTENCY_CONFLICT', 'VALIDATION_FAILED', 'OUT_OF_AREA', 'COVERAGE_UNAVAILABLE'];

// Creates the guest request, and only then stores its photos through saveGuestIntakePhotos, which
// writes the immutable manifest and slots and then records the photo marker on the request. Every
// database rejection (including the service-area check) throws before `store` is reached, so a
// rejected request does no Storage, photo or marker I/O at all.
/** @param {{client:any,key:string,payload:any,fingerprint:string,photos:any[],store?:any,other?:boolean,car?:Record<string,unknown>|null,prepare?:(id:string)=>Promise<void>}} input */
export async function saveGuestIntake({ client, key, payload, fingerprint, photos, store = saveGuestIntakePhotos, other = false, car = null, prepare }) {
  const { data, error, status } = await client.rpc('care_submit_guest_request', {
    p_key: key, p_payload: payload, p_fingerprint: fingerprint,
  });
  if (error) {
    if (status === 401 || status === 403) throw new GuestError('CONFIGURATION_UNAVAILABLE');
    if (error.code === 'P0001' && GUEST_DB_ERRORS.includes(error.message)) throw new GuestError(error.message);
    throw new GuestError('UNAVAILABLE');
  }
  const receipt = guestReceipt(data);
  // Before the photos, which are what makes a request count as complete: if this fails the phone sends it again, so a job
  // that isn't a car can never be saved without its mark and go out to every car repairer.
  if (other) {
    const marked = await client.from('care_job_dispatches').update({ needs: ['other'] }).eq('request_id', receipt.id).select('request_id');
    if (marked.error || marked.data?.length !== 1) throw new GuestError('UNAVAILABLE');
  }
  await prepare?.(receipt.id);
  await keepGuestCar(client, receipt.id, car);
  await store({ db: client, bucket: client.storage.from('private-media'), requestId: receipt.id, photos });
  return receipt;
}

/** The receipt of a request that is completely saved, photos included. Null means it should be sent again with the same key. */
export async function findGuestIntake({ client, key, photos }) {
  const { data, error } = await client.from('care_guest_requests').select('id,stage,created_at').eq('idempotency_key', key).maybeSingle();
  if (error) throw new GuestError('UNAVAILABLE');
  if (!data) return null;
  if (photos > 0) {
    const saved = await client.from('care_request_photo_sets').select('photo_count').eq('request_id', data.id).eq('request_kind', 'guest').maybeSingle();
    if (saved.error) throw new GuestError('UNAVAILABLE');
    if (saved.data?.photo_count !== photos) return null;
  }
  return guestReceipt(data);
}
