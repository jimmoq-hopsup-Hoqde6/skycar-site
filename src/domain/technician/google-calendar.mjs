/** @typedef {{available:boolean,practice:boolean,connection:null|{status:'connected'|'reconnect',practice:boolean,checked_at:string|null},url?:string}} GoogleCalendar */

/** @param {unknown} value @returns {GoogleCalendar} */
export function readGoogleCalendar(value) {
  const calendar = /** @type {any} */ (value), saved = calendar?.connection;
  if (typeof calendar?.available !== 'boolean' || typeof calendar.practice !== 'boolean' ||
    !(saved === null || (['connected', 'reconnect'].includes(saved?.status) && typeof saved.practice === 'boolean' && (saved.checked_at === null || Number.isFinite(Date.parse(saved.checked_at))))) ||
    !(calendar.url === undefined || (typeof calendar.url === 'string' && calendar.url.startsWith('https://accounts.google.com/')))) throw new Error('Google Calendar could not be verified.');
  return calendar;
}
