// Saved plate lookups. PlateAPI is paid per lookup, so a plate already looked up is answered from here.
import { createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readSavedFound, type Plate } from "../../domain/vehicle/identify.ts";
import type { SavedLookups } from "./identify-http.ts";

/**
 * Off (null) unless VEHICLE_LOOKUP_KEEP_DAYS is a number of days up to 90. PlateAPI has to agree to it first. 30 suits a
 * second quote, and is short enough to notice a plate that moved to another car.
 */
export function lookupKeepDays(env: Record<string, string | undefined> = process.env): number | null {
  const days = /^\d{1,2}$/.test(env.VEHICLE_LOOKUP_KEEP_DAYS ?? "") ? Number(env.VEHICLE_LOOKUP_KEEP_DAYS) : 0;
  return days >= 1 && days <= 90 ? days : null;
}
const TABLE = "vehicle_lookup_results";
const oldest = (now: number, days: number) => new Date(now - days * 86_400_000).toISOString();

export function createSavedLookups({ db, secret, days, now = Date.now }: { db: () => SupabaseClient; secret: () => string; days: number; now?: () => number }): SavedLookups {
  // Plates are personal details, so the table only ever holds a scrambled form that is useless without the server's key.
  const scrambled = ({ text, state }: Plate) => createHmac("sha256", secret()).update(`vehicle-plate:${state}:${text}`).digest("hex");
  return {
    async read(plate) {
      const { data, error } = await db().from(TABLE).select("found").eq("plate", scrambled(plate)).gt("found_at", oldest(now(), days)).abortSignal(AbortSignal.timeout(3000)).maybeSingle();
      if (error) throw new Error("saved lookups unavailable");
      return data ? readSavedFound(data.found) : null;
    },
    async save(plate, { cars, style }) {
      const { error } = await db().from(TABLE).upsert({ plate: scrambled(plate), found: { cars, style }, found_at: new Date(now()).toISOString() }).abortSignal(AbortSignal.timeout(3000));
      if (error) throw new Error("saved lookups unavailable");
    },
  };
}

/** Runs with the ten-minute sweep. With saving switched off, it deletes everything saved before. A failure is only logged: the next run tries again, and old rows are never used. */
export async function forgetOldLookups(db: SupabaseClient, days = lookupKeepDays(), now = Date.now()) {
  try {
    const { error } = await db.from(TABLE).delete().lte("found_at", oldest(now, days ?? 0));
    if (error) throw error;
  } catch { console.warn(JSON.stringify({ event: "vehicle_lookups_not_deleted" })); }
}
