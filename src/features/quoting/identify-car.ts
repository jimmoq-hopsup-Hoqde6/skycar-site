// Asks Skycar's server which car a photo or number plate belongs to (docs/VEHICLE_LOOKUP.md).

import { practiceCar, type Identified, type Plate } from "@/domain/vehicle/identify";
import { preparePhoto } from "@/features/care/prepare-photo";

/** The server answered with a reason the customer can read, such as too many tries. */
export class Refused extends Error {}

/** The style and colour in a photo of a car that is already found. Its plate isn't looked up again. */
export const readLooks = async (photo: File): Promise<Pick<Identified, "style" | "colour">> => ask(await preparePhoto(photo, "car.jpg"), "?only=looks");

/** Practice mode sends nothing: a photo stays on the device and the answer is a fixed example. */
export async function identifyCar(input: File | Plate, practice: boolean): Promise<Identified> {
  if (practice) return new Promise(resolve => setTimeout(() => resolve(practiceCar(input instanceof File ? null : input)), 1200));
  const photo = input instanceof File ? await preparePhoto(input, "car.jpg") : null;
  return ask(photo ?? JSON.stringify({ plate: (input as Plate).text, state: (input as Plate).state }));
}

async function ask(body: File | string, query = ""): Promise<Identified> {
  const response = await fetch(`/api/v1/vehicles/identify${query}`, {
    method: "POST", cache: "no-store", credentials: "same-origin",
    headers: { "Content-Type": typeof body !== "string" ? "image/jpeg" : "application/json" },
    body, signal: AbortSignal.timeout(38_000),
  });
  const envelope = await response.json();
  if (response.ok && envelope?.data) return envelope.data as Identified;
  throw new Refused(typeof envelope?.error?.message === "string" ? envelope.error.message : "We can’t look up your car right now.");
}
