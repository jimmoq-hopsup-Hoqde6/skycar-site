// Tells the customer and the technician when rain is likely for a booking in the next two days.
import { bookingForecast, type AreaForecast } from "../../domain/weather/forecast.ts";

type Booking = { journey_id: string; postcode: string; starts_at: string; ends_at: string };

/**
 * Once per appointment time: the database refuses a second alert, a moved booking and one that is off.
 * Never throws; the next run tries again.
 */
export async function sendRainAlerts({ db, forecasts, now = Date.now(), limit = 200 }: {
  db: any; forecasts: (postcodes: string[]) => Promise<Map<string, AreaForecast>>; now?: number; limit?: number;
}) {
  const summary = { checked: 0, alerted: 0, failed: 0 };
  try {
    const { data, error } = await db.rpc("care_rain_watch", { p_limit: limit });
    if (error || !Array.isArray(data)) throw new Error("WATCH_FAILED");
    const bookings = data as Booking[];
    const areas = await forecasts([...new Set(bookings.map(booking => booking.postcode))]);
    for (const booking of bookings) {
      const forecast = bookingForecast(areas.get(booking.postcode), booking.starts_at, booking.ends_at, now);
      if (forecast?.status !== "ready") continue;
      summary.checked++;
      if (forecast.rain !== "likely") continue;
      const result = await db.rpc("care_record_rain_alert", { p_id: booking.journey_id, p_starts_at: booking.starts_at, p_chance: forecast.chance, p_mm: forecast.mm });
      if (result.error) { summary.failed++; console.error(JSON.stringify({ event: "rain_alert_failed", id: booking.journey_id })); }
      else if (result.data === true) summary.alerted++;
    }
  } catch { summary.failed++; console.error(JSON.stringify({ event: "rain_watch_failed" })); }
  return summary;
}
