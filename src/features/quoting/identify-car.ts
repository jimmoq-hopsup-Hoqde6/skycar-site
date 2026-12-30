// Asks Skycar's server which car a photo or number plate belongs to (docs/VEHICLE_LOOKUP.md).

import { practiceCar, type Identified, type Plate } from "@/domain/vehicle/identify";
import { preparePhoto } from "@/features/care/prepare-photo";

/** The server answered with a reason the customer can read, such as too many tries. */
export class Refused extends Error {}

/** Practice mode sends nothing: a photo stays on the device and the answer is a fixed example. */
export async function identifyCar(input: File | Plate, practice: boolean): Promise<Identified> {
  if (practice) return new Promise(resolve => setTimeout(() => resolve(practiceCar(input instanceof File ? null : input)), 1200));
  const photo = input instanceof File ? await preparePhoto(input, "car.jpg") : null;
  const response = await fetch("/api/v1/vehicles/identify", {
    method: "POST", cache: "no-store", credentials: "same-origin",
    headers: { "Content-Type": photo ? "image/jpeg" : "application/json" },
    body: photo ?? JSON.stringify({ plate: (input as Plate).text, state: (input as Plate).state }), signal: AbortSignal.timeout(38_000),
  });
  const envelope = await response.json();
  if (response.ok && envelope?.data) return envelope.data as Identified;
  throw new Refused(typeof envelope?.error?.message === "string" ? envelope.error.message : "We can’t look up your car right now.");
}
