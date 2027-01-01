// Past repairs on a technician's profile (docs/REPAIR_PHOTOS.md, D-049).
/** What was repaired. Staff pick from this list, so nothing a customer typed becomes public. */
export const REPAIR_PARTS = Object.freeze(['Bumper', 'Door', 'Guard', 'Quarter panel', 'Bonnet', 'Roof', 'Boot or tailgate', 'Side skirt', 'Mirror', 'Wheel', 'Several panels', 'Other repair']);
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isPictureId = value => typeof value === 'string' && UUID.test(value);
export const repairPhotoUrl = (picture, side) => `/api/v1/care/repairs/${picture}/${side}`;

/** @typedef {{total:number,repairs:{picture:string,part:string}[]}} RepairGallery */
/** One technician's public repairs. Anything unverifiable is left out.
 * @param {unknown} value @returns {RepairGallery|undefined} */
export function readRepairGallery(value) {
  const gallery = /** @type {any} */ (value);
  if (!gallery || !Number.isInteger(gallery.total) || !Array.isArray(gallery.repairs)) return undefined;
  const repairs = gallery.repairs.filter(item => isPictureId(item?.picture) && REPAIR_PARTS.includes(item.part)).map(({ picture, part }) => ({ picture, part }));
  return repairs.length ? { total: Math.max(gallery.total, repairs.length), repairs } : undefined;
}

/** @typedef {'private'|'waiting'|'shown'|'declined'} ShareStatus */
/** What the customer's booking says about sharing. Undefined when there is nothing to ask or take back.
 * @param {unknown} value @returns {{expert:string,status:ShareStatus}|undefined} */
export function readRepairShare(value) {
  const share = /** @type {any} */ (value);
  if (!share || typeof share.expert !== 'string' || !['private', 'waiting', 'shown', 'declined'].includes(share.status)) return undefined;
  return share.possible === true || share.status !== 'private' ? { expert: share.expert, status: share.status } : undefined;
}

/** A redrawn JPEG without the hidden details a camera adds, such as where the photo was taken.
 * @param {Uint8Array} bytes */
export function isCleanJpeg(bytes) {
  const data = Buffer.from(bytes);
  return data.length >= 128 && data.length <= 900_000 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff && !data.includes('Exif\0\0');
}
