import 'server-only';
import { createSupabaseServerClient, createSupabaseTrustedServerClient } from '@/server/supabase/server';
import { featureEnabled } from '@/server/env';
import { cleaningPricesFault } from './cleaning-prices-http.mjs';

type Price = { package: string; size: string; price_cents: number; minutes: number };

async function run(prices: Price[] | null, expectedAccount?: string) {
  if (!featureEnabled('CARE')) throw cleaningPricesFault('UNAVAILABLE');
  const session = await createSupabaseServerClient();
  const auth = await session.auth.getUser();
  if (auth.error || !auth.data.user) throw cleaningPricesFault('UNAUTHENTICATED');
  const actor = auth.data.user.id;
  if (expectedAccount !== undefined && actor !== expectedAccount) throw cleaningPricesFault('FORBIDDEN');
  if (!featureEnabled('CLEANING_PRICES')) {
    if (prices) throw cleaningPricesFault('UNAVAILABLE');
    return { account: actor, data: { open: false, offers_cleaning: false, prices: [] } };
  }
  // The database checks the technician role and link, and only ever touches that technician's own list.
  const result = await createSupabaseTrustedServerClient().rpc('care_technician_cleaning_prices', { p_actor: actor, p_prices: prices });
  if (result.error) throw cleaningPricesFault(result.error.code === 'P0001' ? result.error.message : 'UNAVAILABLE');
  return { account: actor, data: { open: true, ...result.data } };
}

export const readTechnicianCleaningPrices = () => run(null);
export const saveTechnicianCleaningPrices = (prices: Price[], account: string) => run(prices, account);
