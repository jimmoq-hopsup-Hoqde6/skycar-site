// Turns an area's forecast into what a booking shows: rain likely, possible or not expected.
// The rules are Skycar's own and easy to change; see docs/WEATHER.md.

/** Forecasts further ahead than this are not reliable enough to show. */
export const FORECAST_DAYS = 9;
/** Both sides are told when rain is likely this close to the appointment. */
export const ALERT_HOURS = 48;
/** An older forecast is never shown as current. */
export const MAX_AGE_HOURS = 24;

const LIKELY_CHANCE = 60;
const POSSIBLE_CHANCE = 30;
// Used only where the weather service gives an amount but no chance.
const LIKELY_MM = 1;
const POSSIBLE_MM = 0.2;

const HOUR = 3_600_000;

export type Rain = "likely" | "possible" | "unlikely";
/** One stretch of the forecast. `chance` is a percentage; not every place has one. */
export type Period = { from: string; hours: number; chance: number | null; mm: number };
export type ForecastSource = "met" | "practice";
export type AreaForecast = { source: ForecastSource; checked_at: string; periods: Period[] };
export type BookingForecast =
  | { status: "ready"; rain: Rain; chance: number | null; mm: number; source: ForecastSource; checked_at: string }
  | { status: "later"; from: string }
  | { status: "unavailable" };
export type RainOutlook = { source: ForecastSource; until: string; days: { date: string; rain: "likely" | "possible"; chance: number | null }[] };

function rainLevel(chance: number | null, mm: number): Rain {
  if (chance === null) return mm >= LIKELY_MM ? "likely" : mm >= POSSIBLE_MM ? "possible" : "unlikely";
  return chance >= LIKELY_CHANCE ? "likely" : chance >= POSSIBLE_CHANCE ? "possible" : "unlikely";
}

/** The wettest of several periods. Periods can overlap, so amounts are never added up. */
function wettest(periods: Period[]) {
  const chances = periods.flatMap(period => (period.chance === null ? [] : [period.chance]));
  const chance = chances.length ? Math.max(...chances) : null;
  const mm = Math.max(...periods.map(period => period.mm));
  return { rain: rainLevel(chance, mm), chance, mm };
}

const periodEnd = (period: Period) => Date.parse(period.from) + period.hours * HOUR;
const current = (area: AreaForecast | null | undefined, now: number): area is AreaForecast =>
  !!area && area.periods.length > 0 && now - Date.parse(area.checked_at) <= MAX_AGE_HOURS * HOUR;

/** The forecast around one appointment. Null once it is over. */
export function bookingForecast(area: AreaForecast | null | undefined, startsAt: string, endsAt: string, now = Date.now()): BookingForecast | null {
  const start = Date.parse(startsAt), end = Date.parse(endsAt);
  if (!(end > start) || end <= now) return null;
  const later = { status: "later" as const, from: new Date(start - FORECAST_DAYS * 24 * HOUR).toISOString() };
  if (start - now > FORECAST_DAYS * 24 * HOUR) return later;
  if (!current(area, now)) return { status: "unavailable" };
  const during = area.periods.filter(period => Date.parse(period.from) < end && periodEnd(period) > Math.max(start, now));
  if (!during.length) return { status: "unavailable" };
  return { status: "ready", ...wettest(during), source: area.source, checked_at: area.checked_at };
}

const adelaide = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Adelaide", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
function adelaideTime(at: number) {
  const part = Object.fromEntries(adelaide.formatToParts(at).map(({ type, value }) => [type, value]));
  return { date: `${part.year}-${part.month}-${part.day}`, hour: Number(part.hour) + Number(part.minute) / 60 };
}

/** Days with rain about during working hours (8 am to 5 pm), for a technician choosing a time to offer. */
export function rainOutlook(area: AreaForecast | null | undefined, now = Date.now()): RainOutlook | null {
  if (!current(area, now)) return null;
  const days = new Map<string, Period[]>();
  for (const period of area.periods) {
    if (periodEnd(period) <= now) continue;
    const { date, hour } = adelaideTime(Date.parse(period.from));
    if (hour < 17 && hour + period.hours > 8) days.set(date, [...(days.get(date) ?? []), period]);
  }
  const dates = [...days.keys()].sort();
  if (!dates.length) return null;
  return {
    source: area.source,
    until: dates[dates.length - 1],
    days: dates.flatMap(date => {
      const { rain, chance } = wettest(days.get(date)!);
      return rain === "unlikely" ? [] : [{ date, rain, chance }];
    }),
  };
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isTime = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const isChance = (value: unknown): value is number | null => value === null || (typeof value === "number" && value >= 0 && value <= 100);
const isAmount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isSource = (value: unknown): value is ForecastSource => value === "met" || value === "practice";

export function readPeriods(value: unknown): Period[] {
  if (!Array.isArray(value) || !value.length || value.length > 60) throw new Error("Unsupported forecast");
  return value.map(item => {
    if (!isObject(item) || !isTime(item.from) || !(item.hours === 6) || !isChance(item.chance) || !isAmount(item.mm)) throw new Error("Unsupported forecast");
    return { from: item.from, hours: item.hours, chance: item.chance, mm: item.mm };
  });
}

/** The weather is an extra: anything unexpected is left out, never an error on the booking. */
export function readBookingForecast(value: unknown): BookingForecast | null {
  if (!isObject(value)) return null;
  if (value.status === "unavailable") return { status: "unavailable" };
  if (value.status === "later" && isTime(value.from)) return { status: "later", from: value.from };
  const { rain, chance, mm, source, checked_at } = value;
  if (value.status === "ready" && (rain === "likely" || rain === "possible" || rain === "unlikely") && isChance(chance) && isAmount(mm) && isSource(source) && isTime(checked_at)) {
    return { status: "ready", rain, chance, mm, source, checked_at };
  }
  return null;
}

export function readRainOutlook(value: unknown): RainOutlook | null {
  if (!isObject(value) || !isSource(value.source) || !isTime(value.until) || !Array.isArray(value.days)) return null;
  const days = value.days.filter((day): day is RainOutlook["days"][number] =>
    isObject(day) && isTime(day.date) && (day.rain === "likely" || day.rain === "possible") && isChance(day.chance));
  return days.length === value.days.length ? { source: value.source, until: value.until, days } : null;
}
