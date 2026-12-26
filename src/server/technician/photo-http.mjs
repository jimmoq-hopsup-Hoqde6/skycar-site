import { isTrustedWriteOrigin } from '../http/request-origin.mjs';
import { ApiFault, API_ROUTE_TEMPLATES, apiResult, withApiBoundary } from '../http/api-boundary.mjs';
import { readJson, strictObject } from '../auth/http.mjs';
import { photoResponse } from './photo-files.mjs';

const MAX_BYTES = 900_000;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const INVALID = 'Choose approve, or decline with a reason of 10 to 500 characters.';
const errors = {
  UNAUTHENTICATED: [401, 'Sign in to continue.'],
  FORBIDDEN: [403, 'This account can’t do that.'],
  NOT_FOUND: [404, 'This photo is no longer available.'],
  VALIDATION_FAILED: [400, INVALID],
  PHOTO_CHANGED: [409, 'This photo was replaced or already decided. Refresh to see the latest.'],
  CSRF_FAILED: [403, 'Add your photo from Skycar.'],
  INVALID_PHOTO: [400, 'We couldn’t read that photo. Try another one.'],
  TOO_MANY: [429, 'You’ve changed your photo many times today. Please try again tomorrow.'],
};
export function photoFault(code) {
  const known = Object.hasOwn(errors, code);
  return known ? new ApiFault(code, ...errors[code]) : new ApiFault('PHOTO_UNAVAILABLE', 503, 'Your photo could not be loaded or saved. Please try again.');
}

async function readJpeg(request, origin) {
  if (!isTrustedWriteOrigin(request, origin)) throw photoFault('CSRF_FAILED');
  if (request.headers.get('content-type') !== 'image/jpeg') throw photoFault('INVALID_PHOTO');
  const reader = request.body?.getReader();
  if (!reader) throw photoFault('INVALID_PHOTO');
  const chunks = []; let size = 0;
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      size += part.value.length;
      if (size > MAX_BYTES) { await reader.cancel(); throw photoFault('INVALID_PHOTO'); }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = Buffer.concat(chunks);
  if (size < 128 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw photoFault('INVALID_PHOTO');
  return bytes;
}

export function createTechnicianPhotoHandlers(dependencies, options = {}) {
  const boundary = async (request, route, action) => {
    const response = await withApiBoundary(request, route, action, options);
    response.headers.set('Vary', 'Cookie');
    return response;
  };
  const own = API_ROUTE_TEMPLATES.technicianPhoto, staff = API_ROUTE_TEMPLATES.operationsTechnicianPhotos;
  return {
    state: request => boundary(request, own, async () => apiResult(await dependencies.state())),
    save: request => boundary(request, own, async () => apiResult(await dependencies.save(await readJpeg(request, options.origin)))),
    /** The picture itself, for the person in it and for staff. */
    async view(request, id) {
      let bytes;
      const failed = await boundary(request, own, async () => {
        if (!UUID.test(id)) throw photoFault('NOT_FOUND');
        bytes = await dependencies.view(id);
        return apiResult(null);
      });
      return bytes ? photoResponse(bytes) : failed;
    },
    list: request => boundary(request, staff, async () => apiResult({ photos: await dependencies.list() })),
    decide: request => boundary(request, staff, async () => {
      const body = strictObject(await readJson(request, INVALID), ['id', 'decision', 'note', 'same_person'], INVALID);
      const approving = body.decision === 'approved';
      const note = typeof body.note === 'string' ? body.note.trim() : null;
      if (typeof body.id !== 'string' || !UUID.test(body.id) || !(approving || body.decision === 'declined')
        || (approving ? body.note !== undefined || body.same_person !== true : !note || note.length < 10 || note.length > 500)) throw photoFault('VALIDATION_FAILED');
      return apiResult(await dependencies.decide({ id: body.id, decision: body.decision, note }));
    }),
  };
}
