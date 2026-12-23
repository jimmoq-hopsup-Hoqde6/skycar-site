// The only code that talks to Google. The two smallest permissions that do the job:
//   calendar.freebusy     when the technician is busy, never what with
//   calendar.app.created  the "Skycar jobs" calendar Skycar makes, and nothing else in their account
export const SCOPES = ['https://www.googleapis.com/auth/calendar.freebusy', 'https://www.googleapis.com/auth/calendar.app.created'];
const API = 'https://www.googleapis.com/calendar/v3';
const ZONE = 'Australia/Adelaide';

/** `reconnect` is true when the technician has to give permission again. */
export class GoogleError extends Error {
  constructor(message, { status = 0, reconnect = false } = {}) { super(message); this.name = 'GoogleError'; this.status = status; this.reconnect = reconnect; }
}

export function consentUrl({ clientId, redirectUri, state }) {
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: SCOPES.join(' '), state, access_type: 'offline', prompt: 'consent' })}`;
}

export function createGoogleCalendar({ clientId, clientSecret, fetch: fetcher = fetch, timeoutMs = 10_000 }) {
  const send = async (url, options) => {
    let response;
    try { response = await fetcher(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeoutMs), ...options }); }
    catch { throw new GoogleError('Google did not answer'); }
    const body = response.status === 204 ? null : await response.json().catch(() => null);
    return { response, body };
  };
  const token = async fields => {
    const { response, body } = await send('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...fields }) });
    if (!response.ok) throw new GoogleError('Google refused the sign-in', { status: response.status, reconnect: body?.error === 'invalid_grant' });
    return body;
  };
  const revoke = async refreshToken => { await send('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: refreshToken }) }); };

  return {
    revoke,
    /** Turns the code from Google's page into a lasting key. Null if the technician unticked a permission. */
    async exchange(code, redirectUri) {
      const body = await token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri });
      if (typeof body?.refresh_token !== 'string') throw new GoogleError('Google sent no lasting key');
      const granted = String(body.scope ?? '').split(' ');
      if (SCOPES.every(scope => granted.includes(scope))) return body.refresh_token;
      await revoke(body.refresh_token).catch(() => {});
      return null;
    },
    /** One technician's calendar, for one check. */
    async open(refreshToken) {
      const { access_token: access } = await token({ grant_type: 'refresh_token', refresh_token: refreshToken });
      const call = async (method, path, data) => {
        const { response, body } = await send(`${API}${path}`, { method, headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) });
        if (!response.ok) throw new GoogleError(`Google Calendar answered ${response.status}`, { status: response.status, reconnect: response.status === 401 });
        return body;
      };
      const events = calendarId => `/calendars/${encodeURIComponent(calendarId)}/events`;
      return {
        async busy(from, to) {
          const body = await call('POST', '/freeBusy', { timeMin: from, timeMax: to, items: [{ id: 'primary' }] });
          const found = body?.calendars && Object.values(body.calendars)[0];
          // An error here means unknown, not free.
          if (!found || found.errors?.length || !Array.isArray(found.busy)) throw new GoogleError('Google did not share the busy times');
          return found.busy.map(({ start, end }) => {
            if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end))) throw new GoogleError('Google sent an unreadable time');
            return { starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString() };
          });
        },
        async createCalendar() { return (await call('POST', '/calendars', { summary: 'Skycar jobs', timeZone: ZONE })).id; },
        /** The id is ours, so repeating a write after a lost reply can't add the job twice. */
        async putEvent(calendarId, event, known) {
          const update = () => call('PUT', `${events(calendarId)}/${event.id}`, { ...event, status: 'confirmed' });
          const insert = () => call('POST', events(calendarId), event);
          try { await (known ? update() : insert()); } catch (error) {
            if (known ? error.status !== 404 : error.status !== 409) throw error;
            await (known ? insert() : update());
          }
        },
        async removeEvent(calendarId, id) {
          try { await call('DELETE', `${events(calendarId)}/${id}`); } catch (error) { if (![404, 410].includes(error.status)) throw error; }
        },
      };
    },
  };
}

/** Stands in for Google on the test site: made-up busy times, and job events that go nowhere. */
export function createPracticeCalendar(now = () => new Date()) {
  return { async open() { return {
    async busy() {
      const at = (days, hour) => new Date(Math.floor(now().getTime() / 864e5) * 864e5 + days * 864e5 + hour * 36e5).toISOString();
      // 9 to 11 am and 1 to 3 pm in daylight saving time.
      return [2, 3, 6].flatMap(day => [{ starts_at: at(day, -1.5), ends_at: at(day, 0.5) }, { starts_at: at(day, 2.5), ends_at: at(day, 4.5) }]);
    },
    async createCalendar() { return 'practice'; }, async putEvent() {}, async removeEvent() {},
  }; } };
}
