// A sample picture of the same make, model, year and colour, for a Garage car without the customer's own photo.
// See docs/GARAGE_CAR_PAGE.md. Only those four details leave Skycar: never the plate, the variant or who owns the car.
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GarageError, requireUuid } from "../../domain/garage/vehicles.mjs";
import { garageColour, type GarageCar } from "../../domain/garage/car-looks.ts";
import { popularLooks, popularShape } from "../../domain/garage/popular-cars.ts";

type Env = Record<string, string | undefined>;
/** Off unless CAR_PICTURES says otherwise: pictures can cost money and the car's details go to another company. */
export const samplePicturesOn = (env: Env = process.env) => env.CAR_PICTURES === "on" && !!env.CARIMAGERY_KEY;

export type Look = Readonly<{ make: string; model: string; year: number | null; colour: string }>;
/** ready: its address. pending: being made. none: there is no such picture. */
export type PictureAnswer = { status: "ready"; url: string } | { status: "pending" } | { status: "none" };
/** Any company that turns a look into a picture fits here. */
export type PictureSource = (look: Look) => Promise<PictureAnswer>;
type Picture = { bytes: ArrayBuffer; type: "image/webp" | "image/png" };
/** Pictures live in Skycar's own private storage. `read` answers null for a look that hasn't been asked for lately. */
type SavedLooks = {
  read: (look: Look) => Promise<{ picture: Picture | null } | null>;
  save: (look: Look, picture: Picture | null) => Promise<void>;
  /** Pictures received since the start of this calendar month (UTC), which is how Carimagery counts. */
  thisMonth: () => Promise<number>;
  missing: (looks: readonly Look[]) => Promise<Look[]>;
};

const DAY = 86_400_000, ASK_AGAIN_DAYS = 30, MAX_BYTES = 2_000_000;
/** New pictures per calendar month. The default is Carimagery's free allowance, so nothing is charged. */
export function monthlyPictures(env: Env = process.env) {
  return /^[1-9]\d{0,3}$/.test(env.CAR_PICTURES_MONTHLY ?? "") ? Number(env.CAR_PICTURES_MONTHLY) : 100;
}
/** Carimagery has no purple, and would answer with a silver car. */
const NO_PICTURE = ["purple"];
const tidy = (value: string) => value.trim().replace(/\s+/g, " ");

/** What to ask for, or null when the colour isn't known: a picture in the wrong colour is worse than the drawing. */
export function lookOf(car: Pick<GarageCar, "make" | "model" | "year" | "year_to" | "colour">, now = new Date()): Look | null {
  const colour = garageColour(car);
  if (!colour || NO_PICTURE.includes(colour)) return null;
  // The middle of a range such as 2015-2019 is the least likely to fall in the shape before or after it.
  const middle = car.year === null ? null : Math.floor((car.year + (car.year_to ?? car.year)) / 2);
  const year = middle !== null && middle >= 1900 && middle <= now.getFullYear() + 1 ? middle : null;
  return { make: tidy(car.make), model: tidy(car.model), year, ...(year && popularShape(car.make, car.model, year)), colour };
}

const HOST = "api.carimageryapi.com";
function pictureUrl(value: unknown) {
  try { const url = new URL(String(value)); return url.protocol === "https:" && url.host === HOST ? url.href : null; } catch { return null; }
}

export function createCarimagerySource({ key, fetch: fetcher = fetch, timeoutMs = 8000 }: { key?: string; fetch?: typeof fetch; timeoutMs?: number }): PictureSource {
  return async ({ make, model, year, colour }) => {
    const query = new URLSearchParams({ make, model, ...(year ? { year: String(year) } : {}), color: colour, plate: "none" });
    const response = await fetcher(`https://${HOST}/v1/images?${query}`, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    if (response.status === 202) return { status: "pending" };
    const body = await response.json().catch(() => null);
    if (response.status === 422 && body?.error?.code === "render_failed") return { status: "none" };
    const url = response.ok && body?.status === "ready" ? pictureUrl(body.image?.url) : null;
    if (!url) throw new Error(`Carimagery answered ${response.status}`);
    return { status: "ready", url };
  };
}

const EXTENSIONS = { "image/webp": "webp", "image/png": "png" } as const;
/** Asks for one picture and saves it. The file is fetched here, so the picture company never sees a customer's browser. */
export function createPictureTaker({ source, saved, monthly, fetch: fetcher = fetch }: { source: PictureSource; saved: SavedLooks; monthly: () => number; fetch?: typeof fetch }) {
  return async (look: Look, keepFree = 0): Promise<Picture | "none" | "pending" | "full"> => {
    if (await saved.thisMonth() >= monthly() - keepFree) return "full";
    const answer = await source(look);
    if (answer.status === "pending") return "pending";
    if (answer.status === "none") { await saved.save(look, null); return "none"; }
    const response = await fetcher(answer.url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) });
    const type = response.headers.get("content-type")?.split(";")[0] as Picture["type"], bytes = response.ok ? await response.arrayBuffer() : null;
    if (!bytes?.byteLength || bytes.byteLength > MAX_BYTES || !Object.hasOwn(EXTENSIONS, type)) throw new Error("Sample picture is not readable");
    const picture = { bytes, type };
    await saved.save(look, picture);
    return picture;
  };
}
type TakePicture = ReturnType<typeof createPictureTaker>;

/** One picture per look, shared by every car that looks the same. Nothing says whose car it is. */
export function createSavedLooks(db: () => SupabaseClient, now = Date.now): SavedLooks {
  const table = () => db().from("car_pictures"), bucket = () => db().storage.from("private-media");
  const id = (look: Look) => [look.make, look.model, look.year ?? "", look.colour].join("|").toLowerCase();
  const path = (look: Look, type: Picture["type"]) => `car-pictures/${createHash("sha256").update(id(look)).digest("hex")}.${EXTENSIONS[type]}`;
  const stale = (row: { mime_type: string | null; checked_at: string }) => row.mime_type === null && Date.parse(row.checked_at) < now() - ASK_AGAIN_DAYS * DAY;
  const check = <T extends { error: unknown }>(result: T) => { if (result.error) throw new Error("saved pictures unavailable"); return result; };
  return {
    async read(look) {
      const { data } = check(await table().select("mime_type,checked_at").eq("look", id(look)).maybeSingle());
      if (!data || stale(data)) return null;
      if (!data.mime_type) return { picture: null };
      const file = check(await bucket().download(path(look, data.mime_type))).data!;
      return { picture: { bytes: await file.arrayBuffer(), type: data.mime_type } };
    },
    async save(look, picture) {
      if (picture) check(await bucket().upload(path(look, picture.type), picture.bytes, { contentType: picture.type, upsert: true }));
      check(await table().upsert({ look: id(look), mime_type: picture?.type ?? null, checked_at: new Date(now()).toISOString() }));
    },
    async thisMonth() {
      const today = new Date(now()), start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth())).toISOString();
      return check(await table().select("look", { count: "exact", head: true }).not("mime_type", "is", null).gte("checked_at", start)).count ?? Infinity;
    },
    async missing(looks) {
      const { data } = check(await table().select("look,mime_type,checked_at").in("look", looks.map(id)));
      const known = new Set((data ?? []).filter(row => !stale(row)).map(row => row.look));
      return looks.filter(look => !known.has(id(look)));
    },
  };
}

/** Kept for customers' own cars until the last days of the month, when what is left would go to waste. */
const FOR_CUSTOMERS = 20;
/** Runs with the ten-minute sweep: a few popular cars at a time, until this month's allowance is used. */
export async function collectPictures({ take, saved, groups = popularLooks, each = 3, now = new Date() }: { take: TakePicture; saved: Pick<SavedLooks, "missing">; groups?: readonly (readonly Look[])[]; each?: number; now?: Date }) {
  const lastDays = new Date(now.getTime() + 3 * DAY).getUTCMonth() !== now.getUTCMonth();
  let asked = 0, added = 0;
  try {
    for (const looks of groups) for (const look of await saved.missing(looks)) {
      if (asked++ >= each) return added;
      const result = await take(look, lastDays ? 0 : FOR_CUSTOMERS);
      if (result === "full") return added;
      if (typeof result === "object") added++;
    }
  } catch { console.error(JSON.stringify({ event: "car_picture_collect_failure" })); }
  return added;
}

type Outcome = "off" | "colour" | "none" | "pending";
/** 200 is the picture, 202 means ask again soon, and 204 means the drawing stays. `vehicle` only finds the signed-in owner's cars. */
export function createSamplePictureHandler({ enabled, vehicle, take, saved }: { enabled: () => boolean; vehicle: (id: string) => Promise<GarageCar>; take: TakePicture; saved: Pick<SavedLooks, "read"> }) {
  return async function handle(id: string) {
    const headers = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff" };
    const without = (outcome: Outcome) => new Response(null, { status: outcome === "pending" ? 202 : 204, headers: { ...headers, "X-Skycar-Picture": outcome, ...(outcome === "pending" ? { "Retry-After": "10" } : {}) } });
    try {
      if (!enabled()) return without("off");
      const car = await vehicle(requireUuid(id)), look = lookOf(car);
      if (!look) return without(car.colour ? "none" : "colour");
      const known = await saved.read(look), found = known ? known.picture ?? "none" : await take(look);
      if (typeof found === "object") return new Response(found.bytes, { headers: { ...headers, "Content-Type": found.type } });
      if (found === "full") console.warn(JSON.stringify({ event: "car_picture_limit" }));
      return without(found === "pending" ? "pending" : "none");
    } catch (error) {
      if (error instanceof GarageError) return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status, headers });
      // The drawing is always there, so trouble with pictures is only logged. Never says which car.
      console.error(JSON.stringify({ event: "car_picture_failure" }));
      return without("none");
    }
  };
}
