import "server-only";
import { after } from "next/server";
import type { AreaForecast } from "@/domain/weather/forecast";
import { createSupabaseTrustedServerClient } from "@/server/supabase/server";
import { areaForecasts } from "./area-forecasts";
import { createMetForecast, weatherContact, weatherMode } from "./met";
import { sendRainAlerts } from "./rain-alerts";

const options = () => ({
  db: createSupabaseTrustedServerClient(), mode: weatherMode(), fetchForecast: createMetForecast({ contact: weatherContact() ?? "" }),
});

/** The forecast for one booking's postcode. Undefined while forecasts are switched off, so pages say nothing about weather. */
export async function pageForecast(postcode: unknown): Promise<AreaForecast | null | undefined> {
  if (weatherMode() === "off") return undefined;
  try { return (await areaForecasts([postcode], { ...options(), later: work => after(work) })).get(String(postcode)) ?? null; }
  catch { return null; }
}

/** Saved forecasts for a list of bookings. Lists never wait for the weather service. */
export async function savedForecasts(postcodes: string[]): Promise<Map<string, AreaForecast>> {
  try { return await areaForecasts(postcodes, { ...options(), savedOnly: true }); } catch { return new Map(); }
}

export async function runRainAlerts() {
  if (weatherMode() === "off") return { disabled: true };
  const shared = options();
  return sendRainAlerts({ db: shared.db, forecasts: postcodes => areaForecasts(postcodes, shared) });
}
