import 'server-only';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { featureEnabled } from '@/server/env';
import { reserveOn } from '@/domain/technician/reserve.mjs';
import { calendarFault } from './calendar-http.mjs';

type Command = { action: 'block'; id: string; from: string; to: string; starts: string | null; ends: string | null }
  | { action: 'open'; id: string; date: string | null };

async function run(week: string | null, command?: Command, expectedAccount?: string) {
  if (!featureEnabled('CARE')) throw calendarFault('UNAVAILABLE');
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) throw calendarFault('UNAUTHENTICATED');
  const actor = auth.data.user.id;
  if (expectedAccount !== undefined && actor !== expectedAccount) throw calendarFault('FORBIDDEN');
  // The database checks the technician role and link, and only ever touches that technician's own calendar.
  const db = createSupabaseTrustedServerClient();
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await db.rpc(name, { p_actor: actor, ...args });
    if (result.error) throw calendarFault(result.error.code === 'P0001' ? result.error.message : 'UNAVAILABLE');
    return result.data;
  };
  if (command?.action === 'block') {
    await call('care_technician_block_time', { p_id: command.id, p_from: command.from, p_to: command.to, p_starts: command.starts, p_ends: command.ends });
  } else if (command) {
    await call('care_technician_open_time', { p_id: command.id, p_date: command.date });
  }
  return { account: actor, data: await call('care_technician_week', { p_date: week, p_reserve: reserveOn(process.env) }) };
}

export const readTechnicianWeek = (week: string | null) => run(week);
export const changeTechnicianCalendar = (command: Command, account: string, week: string | null) => run(week, command, account);
