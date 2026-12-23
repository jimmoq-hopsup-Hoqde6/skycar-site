import 'server-only';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { featureEnabled } from '@/server/env';
import { consentUrl, createGoogleCalendar, createPracticeCalendar } from './calendar-client.mjs';
import { googleFault } from './calendar-http.mjs';
import { syncCalendars } from './calendar-sync.mjs';
import { googleCalendarMode, openToken, sealToken } from './settings.mjs';

const origin = () => (process.env.SKYCAR_APP_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');
const redirectUri = () => `${origin()}/api/v1/technician/google-calendar/callback`;
const google = () => createGoogleCalendar({ clientId: process.env.GOOGLE_CLIENT_ID ?? '', clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '' });

async function call(name: string, args: Record<string, unknown>) {
  const { data, error } = await createSupabaseTrustedServerClient().rpc(name, args);
  if (error) throw googleFault(error.code === 'P0001' ? error.message : 'UNAVAILABLE');
  return data;
}
const saveToken = (actor: string, token: string | null) => call('care_google_calendar_connect', { p_actor: actor, p_token: token });

/** Every due calendar, or one technician's own. Does nothing while the feature is off. */
export async function checkGoogleCalendars(actor: string | null = null) {
  const mode = googleCalendarMode();
  if (mode === 'off') return { checked: 0, failed: 0 };
  return syncCalendars({ db: createSupabaseTrustedServerClient(), google: mode === 'on' ? google() : null, practice: mode === 'practice' ? createPracticeCalendar() : null, appOrigin: origin(), actor });
}

export const googleCalendar = {
  mode: () => googleCalendarMode(),
  secure: () => (process.env.SKYCAR_ENV ?? 'demo') !== 'demo',
  async account(expected?: string) {
    if (!featureEnabled('CARE')) throw googleFault('UNAVAILABLE');
    const auth = await (await createSupabaseServerClient()).auth.getUser();
    if (auth.error || !auth.data.user) throw googleFault('UNAUTHENTICATED');
    if (expected !== undefined && auth.data.user.id !== expected) throw googleFault('FORBIDDEN');
    return auth.data.user.id;
  },
  // The database checks the technician role and link in each of these.
  status: (actor: string) => call('care_google_calendar_status', { p_actor: actor }),
  consentUrl: (state: string) => consentUrl({ clientId: process.env.GOOGLE_CLIENT_ID ?? '', redirectUri: redirectUri(), state }),
  async connectPractice(actor: string) { await saveToken(actor, null); await checkGoogleCalendars(actor); },
  async finish(actor: string, code: string) {
    const token = await google().exchange(code, redirectUri());
    if (!token) return false;
    try { await saveToken(actor, sealToken(token, actor)); } catch (error) { await google().revoke(token).catch(() => {}); throw error; }
    await checkGoogleCalendars(actor);
    return true;
  },
  check: (actor: string) => checkGoogleCalendars(actor),
  async disconnect(actor: string) {
    const sealed = await call('care_google_calendar_disconnect', { p_actor: actor });
    // Already forgotten here. If Google can't be told now, the technician can also remove Skycar in their Google account.
    if (typeof sealed === 'string') try { await google().revoke(openToken(sealed, actor)); } catch { console.warn(JSON.stringify({ event: 'google_calendar_revoke_failed' })); }
  },
};
