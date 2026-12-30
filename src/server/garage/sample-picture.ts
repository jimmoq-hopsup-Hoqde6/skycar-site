// A sample picture of the same make, model, style and colour, for a Garage car without the customer's own photo.
// See docs/GARAGE_CAR_PAGE.md. Pictures come only from Skycar's own saved library, so nothing about a customer's car leaves Skycar.
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { GarageError, requireUuid } from "../../domain/garage/vehicles.mjs";
import { garageColour, type GarageCar } from "../../domain/garage/car-looks.ts";
import { asksCab, cabOf, shapeOf } from "../../domain/garage/popular-cars.ts";

type Env = Record<string, string | undefined>;
/** "on" shows the exact model in white, and says so, when there is none in the car's own colour. "same-colour" keeps the coloured drawing then. */
export function samplePictures(env: Env = process.env) {
  return env.CAR_PICTURES === "on" || env.CAR_PICTURES === "same-colour" ? env.CAR_PICTURES : "off";
}

type Picture = { bytes: ArrayBuffer; type: "image/webp" | "image/png" };
type Waiting = { look: string; address: string };
type Library = {
  read: (look: string) => Promise<Picture | null>;
  /** Checked pictures that aren't in Skycar's own storage yet. */
  waiting: (count: number) => Promise<Waiting[]>;
  save: (look: string, picture: Picture) => Promise<void>;
  /** Puts a picture that couldn't be fetched behind the others. */
  later: (look: string) => Promise<void>;
};

const STANDARD = "white";
/** The pictures that may show this car, best first. None when its shape, style or cab isn't sure: a wrong car is never shown. */
export function looksOf(car: Pick<GarageCar, "make" | "model" | "variant" | "year" | "year_to" | "body_style" | "colour">, mode: "on" | "same-colour") {
  const shape = shapeOf(car), own = garageColour(car);
  if (!shape || asksCab(car) && cabOf(car.variant) !== "Double cab") return [];
  return [own, ...(mode === "on" && own !== STANDARD ? [STANDARD] : [])].flatMap(colour => colour ? [{ look: `${shape.id} ${colour}`.toLowerCase(), standIn: colour !== own }] : []);
}

const EXTENSIONS = { "image/webp": "webp", "image/png": "png" } as const, MAX_BYTES = 2_000_000;
/** `car_pictures` lists every picture someone looked at and found right; the files are in Skycar's own private storage. */
export function createLibrary(db: () => SupabaseClient): Library {
  const table = () => db().from("car_pictures"), bucket = () => db().storage.from("private-media"), now = () => new Date().toISOString();
  const path = (look: string, type: Picture["type"]) => `car-pictures/${createHash("sha256").update(look).digest("hex")}.${EXTENSIONS[type]}`;
  const check = <T extends { error: unknown }>(result: T) => { if (result.error) throw new Error("saved pictures unavailable"); return result; };
  return {
    async read(look) {
      const { data } = check(await table().select("mime_type").eq("look", look).maybeSingle());
      if (!data?.mime_type) return null;
      const file = check(await bucket().download(path(look, data.mime_type))).data!;
      return { bytes: await file.arrayBuffer(), type: data.mime_type };
    },
    async waiting(count) {
      return check(await table().select("look,address").is("mime_type", null).not("address", "is", null).order("checked_at").limit(count)).data as Waiting[];
    },
    async save(look, picture) {
      check(await bucket().upload(path(look, picture.type), picture.bytes, { contentType: picture.type, upsert: true }));
      check(await table().update({ mime_type: picture.type, checked_at: now() }).eq("look", look));
    },
    async later(look) { check(await table().update({ checked_at: now() }).eq("look", look)); },
  };
}

const AT_ONCE = 5;
/** Runs with the ten-minute sweep: copies the next checked pictures into Skycar's own storage, until every one is there. */
export async function collectPictures({ library, fetch: fetcher = fetch, count = 40 }: { library: Omit<Library, "read">; fetch?: typeof fetch; count?: number }) {
  let added = 0, failed = 0;
  async function copy({ look, address }: Waiting) {
    try {
      const url = new URL(address);
      if (url.protocol !== "https:" || url.host !== "api.carimageryapi.com") throw new Error("Not a picture address");
      const response = await fetcher(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) });
      const type = response.headers.get("content-type")?.split(";")[0] as Picture["type"], bytes = response.ok ? await response.arrayBuffer() : null;
      if (!bytes?.byteLength || bytes.byteLength > MAX_BYTES || !Object.hasOwn(EXTENSIONS, type)) throw new Error("Sample picture is not readable");
      await library.save(look, { bytes, type }); added++;
    } catch { failed++; await library.later(look); }
  }
  try {
    const queue = await library.waiting(count);
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let next = queue.shift(); next; next = queue.shift()) await copy(next); }));
  } catch { failed++; }
  if (failed) console.error(JSON.stringify({ event: "car_picture_collect_failure", failed }));
  return added;
}

type Outcome = "off" | "colour" | "none";
/** 200 is the picture (`X-Skycar-Shown-In: white` when that isn't the car's own colour), and 204 means the drawing stays. `vehicle` only finds the signed-in owner's cars. */
export function createSamplePictureHandler({ mode, vehicle, library }: { mode: () => ReturnType<typeof samplePictures>; vehicle: (id: string) => Promise<GarageCar>; library: Pick<Library, "read"> }) {
  return async function handle(id: string) {
    const headers = { "Cache-Control": "private, no-store", Vary: "Cookie", "X-Content-Type-Options": "nosniff" };
    const without = (outcome: Outcome) => new Response(null, { status: 204, headers: { ...headers, "X-Skycar-Picture": outcome } });
    try {
      const allowed = mode();
      if (allowed === "off") return without("off");
      const car = await vehicle(requireUuid(id));
      for (const { look, standIn } of looksOf(car, allowed)) {
        const picture = await library.read(look);
        if (picture) return new Response(picture.bytes, { headers: { ...headers, "Content-Type": picture.type, ...(standIn ? { "X-Skycar-Shown-In": STANDARD } : {}) } });
      }
      return without(car.colour ? "none" : "colour");
    } catch (error) {
      if (error instanceof GarageError) return Response.json({ error: { code: error.code, message: error.message } }, { status: error.status, headers });
      // The drawing is always there, so trouble with pictures is only logged. Never says which car.
      console.error(JSON.stringify({ event: "car_picture_failure" }));
      return without("none");
    }
  };
}
