// A booking for a car in the customer's Garage, sent with photos from the same flow as every other booking
// (docs/ONE_BOOKING_FLOW.md). It is saved as the customer's own request, so My Jobs, the car's history, credits and
// business accounts work as they always did for account requests.
import { GuestError, guestReceipt } from '../../domain/care/guest.mjs';
import { saveGuestIntakePhotos } from './journey/photo-service.mjs';

const SAFE = ['UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND', 'IDEMPOTENCY_CONFLICT', 'VALIDATION_FAILED', 'OUT_OF_AREA', 'COVERAGE_UNAVAILABLE'];
const fail = error => { throw new GuestError(error.code === 'P0001' && SAFE.includes(error.message) ? error.message : 'UNAVAILABLE'); };

/** The signed-in customer. Staff logins can't be the customer of a booking. */
export async function garageCustomer(session) {
  const { data, error } = await session.auth.getUser();
  if (error?.status >= 500) throw new GuestError('UNAVAILABLE');
  if (error || !data.user) throw new GuestError('UNAUTHENTICATED');
  const roles = await session.from('user_roles').select('role').eq('user_id', data.user.id);
  if (roles.error) throw new GuestError('UNAVAILABLE');
  const names = roles.data.map(row => row.role);
  if (!names.includes('customer') || names.includes('admin')) throw new GuestError('FORBIDDEN');
  return data.user.id;
}

/**
 * Every step can be repeated with the same key: the request and the contact details are replayed, the photos are write-once.
 * `session` acts as the customer, so the database itself checks that the car is theirs. `client` is the trusted server.
 * @param {{session:any,client:any,actor:any,key:string,vehicleId:string,payload:any,photos:any[],prepare?:(id:string)=>Promise<void>,store?:any}} input
 */
export async function saveGarageIntake({ session, client, actor, key, vehicleId, payload, photos, prepare, store = saveGuestIntakePhotos }) {
  const { service, description, preferred_window, postcode, name, phone, suburb } = payload;
  const saved = await session.rpc('care_submit_request', { p_key: key, p_payload: { vehicle_id: vehicleId, service, description, preferred_window, postcode } });
  if (saved.error) fail(saved.error);
  const { id, created_at } = saved.data?.request ?? {};
  const receipt = guestReceipt({ id, stage: 'request_received', created_at });
  const contact = await client.rpc('care_journey_command', { p_action: 'update_details', p_id: id, p_actor: actor, p_guest_key: null, p_key: key, p_payload: { name, phone, suburb, postcode } });
  if (contact.error) fail(contact.error);
  await prepare?.(id);
  await store({ db: client, bucket: client.storage.from('private-media'), requestId: id, photos, kind: 'account' });
  return receipt;
}

/** The receipt of a completely saved booking of this customer, or null when it should be sent again with the same key. */
export async function findGarageIntake({ client, actor, key, photos }) {
  const read = result => { if (result.error) throw new GuestError('UNAVAILABLE'); return result.data; };
  const command = read(await client.from('care_request_commands').select('request_id').eq('customer_id', actor).eq('operation', 'submit').eq('idempotency_key', key).maybeSingle());
  if (!command) return null;
  const id = command.request_id;
  const contact = read(await client.from('care_journey_commands').select('journey_id').eq('actor_scope', `user:${actor}`).eq('idempotency_key', key).eq('journey_id', id).maybeSingle());
  if (!contact) return null;
  if (photos > 0) {
    const set = read(await client.from('care_request_photo_sets').select('photo_count').eq('request_id', id).eq('request_kind', 'account').maybeSingle());
    if (set?.photo_count !== photos) return null;
  }
  const request = read(await client.from('care_requests').select('id,created_at').eq('id', id).single());
  return guestReceipt({ ...request, stage: 'request_received' });
}
