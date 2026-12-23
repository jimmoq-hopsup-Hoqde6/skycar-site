// Turns a scanned car into a Garage car, and a Garage car into what the quote screen shows.
import { COLOURS, type Car, type Colour, type Plate } from "../vehicle/identify.ts";
import type { Vehicle as Style } from "../quoting/vehicles.ts";

export type GarageCar = Readonly<{
  make: string; model: string; variant: string | null; year: number | null; registration: string | null; registration_state: string | null;
  year_to?: number | null; body_style?: string | null; colour?: string | null;
}>;

/** What the Garage saves. "2018 onwards" has no last year, so no year is saved rather than a wrong one. */
export function garageCar(car: Car, plate: Plate, style: Style | null, colour: Colour | null): GarageCar {
  const years = car.year_to === null ? { year: null, year_to: null } : { year: car.year_from, year_to: car.year_to === car.year_from ? null : car.year_to };
  return { make: car.make, model: car.model, variant: null, ...years, registration: plate.text, registration_state: plate.state, body_style: style, colour };
}

export const garageYears = ({ year, year_to }: Pick<GarageCar, "year" | "year_to">) => year === null ? null : year_to ? `${year}–${year_to}` : String(year);
export const garageColour = ({ colour }: Pick<GarageCar, "colour">): Colour | null => COLOURS.find(name => name === colour) ?? null;
export const garageStyle = ({ body_style }: Pick<GarageCar, "body_style">): Style | null => (["sedan", "hatch", "suv", "ute"] as const).find(name => name === body_style) ?? null;
/** For example "2015–2019 Mercedes-Benz GLC, white". Never the number plate: this goes on the request technicians see. */
export function garageLabel(car: GarageCar) {
  const colour = garageColour(car);
  return `${[garageYears(car), car.make, car.model, car.variant].filter(Boolean).join(" ")}${colour ? `, ${colour}` : ""}`;
}

const plain = (registration: string | null) => (registration ?? "").replace(/[ -]/g, "").toUpperCase();
/** A car saved without its state still counts, so it isn't offered a second time. */
export const sameGarageCar = (a: GarageCar, b: GarageCar) => plain(a.registration) !== "" && plain(a.registration) === plain(b.registration)
  && (!a.registration_state || !b.registration_state || a.registration_state === b.registration_state);
