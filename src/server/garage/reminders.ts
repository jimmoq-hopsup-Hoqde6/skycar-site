// Garage reminders (#170): read own reminders (RLS) and save through the audited database command.
import { createSupabaseServerClient } from '@/server/supabase/server';
import { featureEnabled } from '@/server/env';
import { isTrustedWriteOrigin } from '@/server/http/request-origin.mjs';

const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' };
const fault = (code: string, status: number, message: string) => Response.json({ error: { code, message } }, { status, headers });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function owner() {
  if (!featureEnabled('GARAGE') || !process.env.NEXT_PUBLIC_SUPABASE_URL) return null;
  const client = await createSupabaseServerClient();
  const { data, error } = await client.auth.getClaims();
  if (error || !data?.claims?.sub) return 'UNAUTHENTICATED' as const;
  return client;
}

export async function listReminders() {
  const client = await owner();
  if (client === 'UNAUTHENTICATED') return fault('UNAUTHENTICATED', 401, 'Sign in to see your reminders.');
  if (!client) return fault('GARAGE_UNAVAILABLE', 503, 'Reminders are unavailable right now.');
  const rows = await client.from('vehicle_reminders').select('vehicle_id,rego_expires_on,service_due_on,service_due_km,insurance_renews_on,updated_at').limit(200);
  if (rows.error) return fault('GARAGE_UNAVAILABLE', 503, 'Reminders are unavailable right now.');
  return Response.json({ data: { items: rows.data } }, { headers });
}

export async function saveReminders(request: Request, vehicleId: string) {
  if (!isTrustedWriteOrigin(request)) return fault('CSRF_FAILED', 403, 'Submit this change from Skycar.');
  if (!UUID.test(vehicleId)) return fault('NOT_FOUND', 404, 'This vehicle could not be found.');
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return fault('VALIDATION_FAILED', 400, 'Check the reminder dates and try again.');
  let payload: unknown;
  try { const text = await request.text(); if (text.length > 1024) throw new Error('size'); payload = JSON.parse(text); } catch { return fault('VALIDATION_FAILED', 400, 'Check the reminder dates and try again.'); }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return fault('VALIDATION_FAILED', 400, 'Check the reminder dates and try again.');
  const client = await owner();
  if (client === 'UNAUTHENTICATED') return fault('UNAUTHENTICATED', 401, 'Sign in to save reminders.');
  if (!client) return fault('GARAGE_UNAVAILABLE', 503, 'Reminders are unavailable right now.');
  const result = await client.rpc('garage_set_vehicle_reminders', { p_vehicle_id: vehicleId.toLowerCase(), p_payload: payload });
  if (result.error) {
    const message = result.error.message;
    if (message.includes('NOT_FOUND')) return fault('NOT_FOUND', 404, 'This vehicle could not be found.');
    if (message.includes('VALIDATION_FAILED')) return fault('VALIDATION_FAILED', 400, 'Check the reminder dates and try again.');
    if (message.includes('UNAUTHENTICATED')) return fault('UNAUTHENTICATED', 401, 'Sign in to save reminders.');
    return fault('GARAGE_UNAVAILABLE', 503, 'Reminders couldn’t be saved. Please try again.');
  }
  return Response.json({ data: result.data }, { headers });
}
