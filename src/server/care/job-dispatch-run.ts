import 'server-only';
import { after } from 'next/server';
import { createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { runJourneyNotifications } from '@/server/notifications/run';
import { cleaningPricesOn } from './cleaning';
import { dispatchJobs } from './job-dispatch.mjs';

/** Sends the job out, then emails the technicians who were asked. */
export async function sendJobToTechnicians(id: string | null = null, needs: string[] | null = null) {
  const summary = await dispatchJobs({ db: createSupabaseTrustedServerClient(), id, needs, listPrices: cleaningPricesOn(), rush: true });
  try { await runJourneyNotifications(50); } catch { console.warn(JSON.stringify({ event: 'notification_dispatch_failed' })); }
  return summary;
}

/** The same, once the reply has been sent, so the customer never waits for it. */
export function kickJobDispatch(id: string) {
  after(async () => { try { await sendJobToTechnicians(id); } catch { console.error(JSON.stringify({ event: 'job_dispatch_failed', id })); } });
}
