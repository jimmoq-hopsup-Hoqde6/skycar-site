// Saved forecasts, one per postcode, so many bookings in one area share a single request to the weather service.
import { readPeriods, type AreaForecast } from "../../domain/weather/forecast.ts";
import { knownPostcode, practiceForecast, type ForecastFetcher, type WeatherMode } from "./met.ts";

/** MET Norway updates Australia every six hours, so asking more often gives nothing new. */
const FRESH_MS = 6 * 3_600_000;
const RETRY_MS = 5 * 60_000;
const failedAt = new Map<string, number>();

const log = (event: string, fields: Record<string, unknown> = {}) => console.warn(JSON.stringify({ event, ...fields }));

type Database = any;
export type ForecastOptions = {
  db: Database; mode: WeatherMode; fetchForecast: ForecastFetcher; now?: number;
  /** Runs work after the reply is sent. Without it, old forecasts are renewed before returning. */
  later?: (work: () => Promise<void>) => void;
  /** Only read what is saved. */
  savedOnly?: boolean;
};

/** Never throws: a booking always opens, with or without its weather. */
export async function areaForecasts(postcodes: unknown[], { db, mode, fetchForecast, now = Date.now(), later, savedOnly = false }: ForecastOptions): Promise<Map<string, AreaForecast>> {
  const found = new Map<string, AreaForecast>();
  const wanted = [...new Set(postcodes.filter(knownPostcode))];
  if (mode === "off" || !wanted.length) return found;
  if (mode === "practice") return new Map(wanted.map(postcode => [postcode, practiceForecast(now)]));

  const { data, error } = await db.from("care_weather_forecasts").select("postcode,periods,checked_at").in("postcode", wanted);
  if (error || !Array.isArray(data)) { log("weather_read_failed"); return found; }
  for (const row of data) {
    try { found.set(row.postcode, { source: "met", checked_at: row.checked_at, periods: readPeriods(row.periods) }); } catch { /* fetched again below */ }
  }
  if (savedOnly) return found;

  const renew = async (postcode: string) => {
    if (now - (failedAt.get(postcode) ?? 0) < RETRY_MS) return;
    try {
      const periods = await fetchForecast(postcode);
      const checked_at = new Date(now).toISOString();
      found.set(postcode, { source: "met", checked_at, periods });
      failedAt.delete(postcode);
      const saved = await db.rpc("care_save_weather_forecast", { p_postcode: postcode, p_periods: periods });
      if (saved.error) log("weather_save_failed", { postcode });
    } catch (caught) {
      failedAt.set(postcode, now);
      log("weather_fetch_failed", { postcode, reason: caught instanceof Error ? caught.message.slice(0, 80) : "unknown" });
    }
  };
  const missing = wanted.filter(postcode => !found.has(postcode));
  const old = wanted.filter(postcode => found.has(postcode) && now - Date.parse(found.get(postcode)!.checked_at) >= FRESH_MS);
  const renewOld = async () => { for (const postcode of old) await renew(postcode); };
  for (const postcode of missing) await renew(postcode);
  if (old.length) { if (later) later(renewOld); else await renewOld(); }
  return found;
}
