// The weather service: MET Norway's Locationforecast, worldwide, free, commercial use allowed with credit (CC BY 4.0).
// It is sent the middle of a postcode and nothing else. Any other service that returns periods fits here instead.
import { FORECAST_DAYS, type AreaForecast, type Period } from "../../domain/weather/forecast.ts";
import postcodes from "./postcode-areas.json" with { type: "json" };

type Env = Record<string, string | undefined>;
export type WeatherMode = "off" | "practice" | "on";

/** MET Norway asks every app to say who it is, so "on" also needs a public web address or email. */
export function weatherContact(env: Env = process.env): string | null {
  const contact = env.WEATHER_FORECAST_CONTACT?.trim() ?? "";
  return /^(https:\/\/[^\s()]+|[^\s()@]+@[^\s()@]+\.[^\s()@]+)$/.test(contact) && contact.length <= 200 ? contact : null;
}

/** Off unless WEATHER_FORECAST says otherwise. Production has no practice mode. */
export function weatherMode(env: Env = process.env): WeatherMode {
  if (env.WEATHER_FORECAST === "practice") return (env.SKYCAR_ENV ?? "demo") === "production" ? "off" : "practice";
  return env.WEATHER_FORECAST === "on" && weatherContact(env) ? "on" : "off";
}

const areas: Record<string, number[]> = postcodes.areas;
export const knownPostcode = (postcode: unknown): postcode is string => typeof postcode === "string" && Object.hasOwn(areas, postcode);

const SIX_HOURS = 6 * 3_600_000;
type Entry = { time?: unknown; data?: { next_6_hours?: { details?: Record<string, unknown> } } };

/** Keeps the six-hour blocks that cover the whole forecast, plus the one already under way. */
export function readMetForecast(body: unknown): Period[] {
  const entries = (body as { properties?: { timeseries?: unknown } } | null)?.properties?.timeseries;
  if (!Array.isArray(entries)) throw new Error("Unsupported forecast");
  const periods: Period[] = [];
  for (const [index, entry] of (entries as Entry[]).entries()) {
    const at = typeof entry?.time === "string" ? Date.parse(entry.time) : NaN;
    const details = entry?.data?.next_6_hours?.details;
    if (!Number.isFinite(at) || !details || (index > 0 && at % SIX_HOURS !== 0)) continue;
    const mm = details.precipitation_amount, chance = details.probability_of_precipitation;
    if (typeof mm !== "number" || !(mm >= 0)) continue;
    periods.push({ from: new Date(at).toISOString(), hours: 6, mm, chance: typeof chance === "number" && chance >= 0 && chance <= 100 ? Math.round(chance) : null });
  }
  if (!periods.length) throw new Error("Unsupported forecast");
  return periods.slice(0, 60);
}

export type ForecastFetcher = (postcode: string) => Promise<Period[]>;

export function createMetForecast({ contact, fetch: fetcher = fetch, timeoutMs = 4_000 }: { contact: string; fetch?: typeof fetch; timeoutMs?: number }): ForecastFetcher {
  return async postcode => {
    if (!knownPostcode(postcode)) throw new Error("Unknown postcode");
    const [lat, lon] = areas[postcode];
    const response = await fetcher(`https://api.met.no/weatherapi/locationforecast/2.0/complete?${new URLSearchParams({ lat: String(lat), lon: String(lon) })}`, {
      headers: { "User-Agent": `Skycar/1.0 (${contact})`, Accept: "application/json" }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`MET Norway answered ${response.status}`);
    return readMetForecast(await response.json());
  };
}

/** Made-up weather for demo and test sites: rain likely, possible, then dry, repeating every three days. */
export function practiceForecast(now = Date.now()): AreaForecast {
  const first = Math.floor(now / SIX_HOURS) * SIX_HOURS;
  const periods = Array.from({ length: FORECAST_DAYS * 4 + 4 }, (_, index): Period => {
    const at = first + index * SIX_HOURS;
    // Adelaide's working day starts at about 22:00 UTC the day before.
    const [chance, mm] = [[70, 4], [40, 0.4], [5, 0]][Math.floor((at + SIX_HOURS) / (4 * SIX_HOURS)) % 3];
    return { from: new Date(at).toISOString(), hours: 6, chance, mm };
  });
  return { source: "practice", checked_at: new Date(now).toISOString(), periods };
}
