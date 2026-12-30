"use client";

import { useCallback, useEffect, useState } from "react";
import { garageColour, garageStyle, type GarageCar } from "@/domain/garage/car-looks";
import { ApiError, garageAccountPage, garageApi, type Vehicle } from "./types";

/** signed_out also covers a Garage that can't be reached: the customer carries on without it. */
export type GarageCars = { status: "loading" | "signed_out" | "unavailable" } | { status: "ready"; accountId: string; cars: Vehicle[] };

/** The signed-in customer's saved cars, for picking one or adding the car they just scanned. */
export function useGarageCars(enabled: boolean) {
  const [garage, setGarage] = useState<GarageCars>({ status: "loading" });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    garageAccountPage("?archived=false&limit=50", { signal: controller.signal })
      .then(({ page, accountId }) => { if (!controller.signal.aborted) setGarage({ status: "ready", accountId, cars: page.items }); })
      .catch(error => { if (!controller.signal.aborted) setGarage({ status: error instanceof ApiError && error.code === "UNAUTHENTICATED" ? "signed_out" : "unavailable" }); });
    return () => controller.abort();
  }, [enabled]);
  /** The key makes a retry safe: the same car is never added twice. */
  const add = useCallback(async (car: GarageCar, accountId: string, key: string) => {
    const saved = await garageApi<Vehicle>("", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key, "X-Skycar-Account": accountId }, body: JSON.stringify(car) });
    setGarage(current => current.status === "ready" && current.accountId === accountId ? { ...current, cars: [...current.cars, saved] } : current);
    return saved;
  }, []);
  return { garage, add };
}

/** Saves a type or colour the Garage didn't have yet. It never changes one that is there, and the customer carries on if it fails. */
export async function fillGarageLooks(car: Vehicle, looks: { style: string | null; colour: string | null }, accountId: string) {
  const body_style = garageStyle(car) ?? looks.style, colour = garageColour(car) ?? looks.colour;
  if (body_style === garageStyle(car) && colour === garageColour(car)) return;
  const { id, make, model, variant, year, year_to, registration, registration_state, revision } = car;
  try {
    await garageApi(`/${id}`, { method: "PATCH", keepalive: true, headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID(), "X-Skycar-Account": accountId },
      body: JSON.stringify({ make, model, variant, year, year_to, registration, registration_state, body_style, colour, expected_revision: revision }) });
  } catch { /* they can still add it in the Garage */ }
}

// The car just scanned waits in this browser tab until it is added, so it is still there after signing in.
const SCANNED_CAR_KEY = "skycar-garage.scanned-car.v1";
export function rememberScannedCar(car: GarageCar | null) {
  try { if (car) sessionStorage.setItem(SCANNED_CAR_KEY, JSON.stringify(car)); else sessionStorage.removeItem(SCANNED_CAR_KEY); } catch { /* it can still be added by hand */ }
}
export function scannedCar(): GarageCar | null {
  try {
    const car = JSON.parse(sessionStorage.getItem(SCANNED_CAR_KEY) ?? "null");
    return car && typeof car.make === "string" && typeof car.model === "string" && typeof car.registration === "string" ? car : null;
  } catch { return null; }
}
