// Finding a customer's car from a photo of its front, or from a typed number plate (docs/VEHICLE_LOOKUP.md).
// Answers from outside services are checked here before anyone sees them.

import { VEHICLES, type Vehicle } from "../quoting/vehicles.ts";

export const STATES = ["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"] as const;
export type State = (typeof STATES)[number];
/** Skycar works around Adelaide, so a plate that doesn't show its state is looked up here first. */
export const HOME_STATE: State = "SA";

export const COLOURS = ["white", "black", "silver", "grey", "blue", "red", "green", "yellow", "orange", "brown", "beige", "purple"] as const;
export type Colour = (typeof COLOURS)[number];

export type Plate = Readonly<{ text: string; state: State }>;
export type Car = Readonly<{ make: string; model: string; year_from: number; year_to: number | null }>;
export type Found = Readonly<{ cars: readonly Car[]; style: Vehicle | null }>;
export type PhotoReading = Readonly<{ plate: { text: string; state: State | null } | null; style: Vehicle | null; colour: Colour | null }>;
/**
 * found: one or more cars match the plate. not_found: the plate is on no record. unreadable: no plate could be read.
 * lookup_unavailable: the plate was read, but its car could not be looked up right now.
 * `wait` with it means the plate company only wants a pause: the same plate can be tried again in a minute.
 */
export type Identified = Readonly<{
  status: "found" | "not_found" | "unreadable" | "lookup_unavailable";
  plate: Plate | null; cars: readonly Car[]; style: Vehicle | null; colour: Colour | null; wait?: boolean;
}>;

const MAX_CARS = 6;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | null => (values as readonly unknown[]).includes(value) ? value as T : null;
const isYear = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1900 && (value as number) <= 2100;

/** Plate letters and digits in capitals, or null when it can't be an Australian plate. */
export function readPlate(value: unknown): string | null {
  if (typeof value !== "string" || !/^[a-z0-9 -]{1,14}$/i.test(value.trim())) return null;
  const text = value.replace(/[ -]/g, "").toUpperCase();
  return text.length >= 2 && text.length <= 10 ? text : null;
}

export function readPlateRequest(value: unknown): Plate | null {
  if (!isRecord(value) || Object.keys(value).length !== 2) return null;
  const text = readPlate(value.plate), state = oneOf(STATES, value.state);
  return text && state ? { text, state } : null;
}

/** The AI quoting service's answer for one photo of the front of a car. */
export function readPhotoReading(body: unknown): PhotoReading {
  if (!isRecord(body) || (body.status !== "found" && body.status !== "retake")) throw new Error("Plate photo answer is not readable");
  const looks = { style: oneOf(VEHICLES, body.body), colour: oneOf(COLOURS, body.colour) };
  if (body.status === "retake") return { plate: null, ...looks };
  const text = readPlate(body.plate);
  if (!text) throw new Error("Plate photo answer has no plate");
  return { plate: { text, state: oneOf(STATES, body.state) }, ...looks };
}

const NAMES: Record<string, string> = { KIA: "Kia", RAM: "Ram" };
/** PlateAPI writes names in capitals. Short codes such as GLC, CX-5 and RAV4 stay that way. */
export function tidyName(value: string) {
  return value.trim().replace(/\s+/g, " ").split(" ").map(word => NAMES[word] ?? word.split("-").map(part =>
    /^[A-Z]{4,}\d*$/.test(part) ? part[0] + part.slice(1).toLowerCase() : part).join("-")).join(" ");
}

function styleOf(body: unknown): Vehicle | null {
  if (typeof body !== "string") return null;
  if (/\b(ute|utility|pick-?up|cab chassis)\b/i.test(body)) return "ute";
  if (/\b(van|minivan|campervan|bus|minibus)\b/i.test(body)) return "van";
  if (/\bsuv\b/i.test(body)) return "suv";
  if (/\bhatch(back)?\b/i.test(body)) return "hatch";
  return /\b(sedan|saloon)\b/i.test(body) ? "sedan" : null;
}

function readCar(value: unknown): Car & { style: Vehicle | null } {
  if (!isRecord(value) || typeof value.make !== "string" || !value.make.trim() || value.make.length > 60 || typeof value.model !== "string" || !value.model.trim() || value.model.length > 80
    || !isYear(value.lowest_year) || !(value.highest_year === null || isYear(value.highest_year))) throw new Error("PlateAPI car is not readable");
  return { make: tidyName(value.make), model: tidyName(value.model), year_from: value.lowest_year, year_to: value.highest_year, style: styleOf(value.body) };
}

/** Reads a PlateAPI lookup (https://plateapi.com.au/docs/lookup/). Null means no car is on record for the plate. */
export function readPlateApi(body: unknown): Found | null {
  if (!isRecord(body)) throw new Error("PlateAPI answer is not readable");
  if (body.success !== true) {
    if (body.code === "not_found") return null;
    throw new Error("PlateAPI could not complete the lookup");
  }
  // Trims of the same car differ only in engine or equipment, which a paint repair doesn't depend on, so they count once.
  const all = [body.vehicle, ...(Array.isArray(body.alternatives) ? body.alternatives : [])].map(readCar);
  const cars = [...new Map(all.map(({ make, model, year_from, year_to }) => [[make, model, year_from, year_to].join("|"), { make, model, year_from, year_to }])).values()];
  const styles = new Set(all.map(car => car.style));
  return { cars: cars.slice(0, MAX_CARS), style: styles.size === 1 ? all[0].style : null };
}

/** Reads a saved lookup back. Null when it isn't one, so it is simply looked up again. */
export function readSavedFound(body: unknown): Found | null {
  if (!isRecord(body) || !Array.isArray(body.cars) || !body.cars.length || body.cars.length > MAX_CARS) return null;
  const cars: Car[] = [];
  for (const car of body.cars) {
    if (!isRecord(car) || typeof car.make !== "string" || !car.make || typeof car.model !== "string" || !car.model || !isYear(car.year_from) || !(car.year_to === null || isYear(car.year_to))) return null;
    cars.push({ make: car.make, model: car.model, year_from: car.year_from, year_to: car.year_to });
  }
  return { cars, style: oneOf(VEHICLES, body.style) };
}

export const carYears = ({ year_from, year_to }: Car) => year_to === null ? `${year_from} onwards` : year_from === year_to ? String(year_from) : `${year_from}–${year_to}`;
export const carName = (car: Car) => `${car.make} ${car.model}`;
/** For example "2015–2019 Mercedes-Benz GLC, white". */
export const carLabel = (car: Car, colour: Colour | null) =>
  `${car.year_to === null ? `${carName(car)}, ${carYears(car)}` : `${carYears(car)} ${carName(car)}`}${colour ? `, ${colour}` : ""}`;

/** What the practice mode shows. Nothing is sent anywhere, and the screen says it is an example. */
export const PRACTICE_PLATE = "TEST123";
export function practiceCar(plate: Plate | null): Identified {
  if (!plate) return { status: "found", plate: { text: PRACTICE_PLATE, state: HOME_STATE }, cars: [{ make: "Mercedes-Benz", model: "GLC", year_from: 2015, year_to: 2019 }], style: "suv", colour: "white" };
  if (plate.text !== PRACTICE_PLATE) return { status: "not_found", plate, cars: [], style: null, colour: null };
  return { status: "found", plate, cars: [{ make: "Toyota", model: "Hilux", year_from: 2015, year_to: 2020 }], style: "ute", colour: null };
}
