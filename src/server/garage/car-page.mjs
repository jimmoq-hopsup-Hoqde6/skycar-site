import { createHash, randomUUID } from 'node:crypto';
import { GarageError, publicVehicle, requireUuid } from '../../domain/garage/vehicles.mjs';
import { FILE_EXTENSIONS, readVehicleDocument } from '../../domain/garage/photo.mjs';
import { validateCarCommand } from '../../domain/garage/car-page.mjs';
import { isTrustedWriteOrigin } from '../http/request-origin.mjs';
import { readWrite } from './http.mjs';

const FAILURES = {
  UNAUTHENTICATED: [401, 'Your session has expired. Please sign in again.'], NOT_FOUND: [404, 'This is no longer in your Garage.'],
  VEHICLE_ARCHIVED: [409, 'This vehicle has been archived.'], IDEMPOTENCY_CONFLICT: [409, 'This was already saved with different details. Reload the page and try again.'],
  VALIDATION_FAILED: [400, 'Check the details and try again.'], TOO_MANY: [409, 'This car has reached its limit. Remove something you no longer need first.'],
};
function check({ error, data }) {
  if (!error) return data;
  const known = FAILURES[error.message];
  if (known) throw new GarageError(error.message, ...known);
  throw new GarageError('TEMPORARILY_UNAVAILABLE', 503, 'Your Garage is temporarily unavailable. Please try again.');
}

/** `client` is the signed-in owner's, so the database only ever returns their own rows. `trusted` is for storing and deleting files. */
export function garageCarPage({ client, userId, vehicles, trusted }) {
  const own = async id => publicVehicle(await vehicles.get(id));
  async function file(id, fileId) {
    await own(id);
    const row = check(await client.from('media_assets').select('id,purpose,mime_type,size_bytes,label').eq('vehicle_id', id).eq('id', fileId)
      .in('purpose', ['vehicle_original', 'vehicle_document']).eq('processing_state', 'stored').maybeSingle());
    if (!row || !Object.hasOwn(FILE_EXTENSIONS, row.mime_type)) throw new GarageError('NOT_FOUND', 404, 'This file is no longer in your Garage.');
    return { ...row, path: `${userId}/vehicles/${id}/${row.id}/${row.purpose === 'vehicle_document' ? 'document' : 'original'}.${FILE_EXTENSIONS[row.mime_type]}` };
  }
  return {
    async read(id) {
      const vehicle = await own(id);
      const [details, entries, files, history] = await Promise.all([
        client.from('vehicle_details').select('fuel,transmission,vin,rego_expires_on,service_due_on,service_due_km,insurance_cover,insurer,insurance_renews_on').eq('vehicle_id', id).maybeSingle().then(check),
        client.from('vehicle_entries').select('id,kind,on_date,km,body,done_at,created_at').eq('vehicle_id', id).order('created_at', { ascending: false }).limit(1000).then(check),
        client.from('media_assets').select('id,purpose,mime_type,size_bytes,label,created_at').eq('vehicle_id', id).in('purpose', ['vehicle_original', 'vehicle_document'])
          .eq('processing_state', 'stored').order('created_at', { ascending: false }).limit(300).then(check),
        vehicles.history(id, { limit: 20, after: null, archived: false }),
      ]);
      return { vehicle, details, entries, files, history };
    },
    async change(id, { command, payload }, key, requestId) {
      check(await client.rpc('garage_car_command', { p_vehicle_id: id, p_command: command, p_payload: payload, p_key: key, p_request_id: requestId }));
      return { saved: true };
    },
    async open(id, fileId) {
      const found = await file(id, fileId), stored = await client.storage.from('private-media').download(found.path);
      if (stored.error || !stored.data || stored.data.size !== Number(found.size_bytes)) throw new GarageError('TEMPORARILY_UNAVAILABLE', 503, 'Unable to open this file. Please try again.');
      return { blob: stored.data, mimeType: found.mime_type, name: found.label ?? `Car photo.${FILE_EXTENSIONS[found.mime_type]}` };
    },
    async addDocument(id, upload, requestId) {
      if ((await own(id)).archived_at) throw new GarageError('VEHICLE_ARCHIVED', ...FAILURES.VEHICLE_ARCHIVED);
      const server = trusted();
      // The same upload always gets the same place, so a retry replaces its own unfinished copy.
      const hex = createHash('sha256').update(`skycar:vehicle-document:${userId}:${id}:${upload.key}`).digest('hex');
      const fileId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
      const path = `${userId}/vehicles/${id}/${fileId}/document.${upload.extension}`, bucket = server.storage.from('private-media');
      const saved = check(await server.from('media_assets').select('content_sha256').eq('id', fileId).eq('owner_id', userId).maybeSingle());
      if (saved) {
        if (saved.content_sha256 !== upload.sha256) throw new GarageError('IDEMPOTENCY_CONFLICT', ...FAILURES.IDEMPOTENCY_CONFLICT);
        return { id: fileId };
      }
      if ((await bucket.upload(path, upload.bytes, { contentType: upload.mimeType, upsert: true })).error) throw new GarageError('TEMPORARILY_UNAVAILABLE', 503, 'We couldn’t save this document. Please try again.');
      const result = await server.rpc('garage_save_vehicle_document', { p_actor: userId, p_vehicle_id: id, p_asset_id: fileId, p_object_path: path, p_label: upload.label,
        p_mime_type: upload.mimeType, p_size_bytes: upload.sizeBytes, p_content_sha256: upload.sha256, p_key: upload.key, p_request_id: requestId });
      // Refused for good, so its file must not stay behind. After an unclear failure it stays for the retry.
      if (result.error && Object.hasOwn(FAILURES, result.error.message)) await bucket.remove([path]);
      check(result);
      return { id: fileId };
    },
    async removeFile(id, fileId, requestId) {
      const found = await file(id, fileId), server = trusted();
      if ((await server.storage.from('private-media').remove([found.path])).error) throw new GarageError('TEMPORARILY_UNAVAILABLE', 503, 'We couldn’t remove this file. Please try again.');
      check(await server.rpc('garage_remove_vehicle_file', { p_actor: userId, p_vehicle_id: id, p_asset_id: fileId, p_request_id: requestId }));
      return { removed: true };
    },
  };
}

function sameAccount(request, userId) {
  const expected = request.headers.get('x-skycar-account');
  if (expected !== userId) throw new GarageError('ACCOUNT_CHANGED', 409, 'Your signed-in account changed. Reload your Garage before making changes.');
}

/** Session and storage are injected, so tests go through the same checks. */
export function createGarageCarHandler(getContext) {
  return async function handle(request, operation, id, fileId) {
    const requestId = randomUUID(), headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' };
    try {
      const { repository, userId } = await getContext(), vehicleId = requireUuid(id);
      let data;
      if (operation === 'read') data = await repository.read(vehicleId);
      else if (operation === 'open') {
        const { blob, mimeType, name } = await repository.open(vehicleId, requireUuid(fileId));
        return new Response(blob, { headers: { ...headers, 'Content-Type': mimeType, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, letter => `%${letter.charCodeAt(0).toString(16)}`)}` } });
      } else {
        sameAccount(request, userId);
        if (operation === 'change') { const { key, input } = await readWrite(request); data = await repository.change(vehicleId, validateCarCommand(input), key, requestId); }
        else if (operation === 'document') data = await repository.addDocument(vehicleId, await readVehicleDocument(request), requestId);
        else {
          if (!isTrustedWriteOrigin(request)) throw new GarageError('ORIGIN_REJECTED', 403, 'Reload Skycar and try again from this site.');
          data = await repository.removeFile(vehicleId, requireUuid(fileId), requestId);
        }
      }
      return Response.json({ data, meta: { requestId, accountId: userId } }, { headers });
    } catch (error) {
      const known = error instanceof GarageError;
      return Response.json({ error: { code: known ? error.code : 'INTERNAL_ERROR', message: known ? error.message : 'Something went wrong. Please try again.',
        fieldErrors: known ? error.fieldErrors : {}, retryable: !known || error.status >= 500 }, meta: { requestId } }, { status: known ? error.status : 500, headers });
    }
  };
}
