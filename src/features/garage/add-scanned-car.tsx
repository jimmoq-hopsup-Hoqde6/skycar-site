"use client";

// "Add to your Garage for quick checkout", offered for the car the customer just scanned.

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { garageLabel, sameGarageCar, type GarageCar } from "@/domain/garage/car-looks";
import { ApiError } from "./types";
import { rememberScannedCar, scannedCar, useGarageCars, type GarageCars } from "./use-garage-cars";
import "./add-scanned-car.css";

export function AddToGarage({ car, garage, add, className, onAdded }: { car: GarageCar; garage: GarageCars; add: ReturnType<typeof useGarageCars>["add"]; className?: string; onAdded?: () => void }) {
  const [state, setState] = useState<"idle" | "saving" | "added">("idle");
  const [problem, setProblem] = useState("");
  const key = useRef<string | null>(null);
  if (state === "added") return <p className="garage-added" role="status">✓ Added to your Garage. Next time, just pick it.</p>;
  if (garage.status !== "ready" || garage.cars.some(saved => sameGarageCar(saved, car))) return null;
  const { accountId } = garage;
  async function save() {
    setState("saving"); setProblem("");
    key.current ??= crypto.randomUUID();
    try { await add(car, accountId, key.current); rememberScannedCar(null); setState("added"); onAdded?.(); }
    catch (error) {
      setProblem(error instanceof ApiError && !error.retryable ? error.message : "We couldn’t add your car just now. Please try again.");
      setState("idle");
    }
  }
  return <div className="garage-add">
    <button type="button" className={className} disabled={state === "saving"} onClick={() => void save()}>{state === "saving" ? "Adding…" : "Add to your Garage for quick checkout"}</button>
    {problem && <p role="alert">{problem}</p>}
  </div>;
}

/** After a request is sent, and in the Garage after signing in. Shows nothing without a scanned car. */
export function AddScannedCar({ accountsOpen = false, className, onAdded }: { accountsOpen?: boolean; className?: string; onAdded?: () => void }) {
  const [car, setCar] = useState<GarageCar | null>(null);
  // Read after the page has loaded, because the server can't see this browser's storage.
  useEffect(() => { queueMicrotask(() => setCar(scannedCar())); }, []);
  const [added, setAdded] = useState(false);
  const { garage, add } = useGarageCars(car !== null);
  if (!car) return null;
  if (garage.status === "signed_out") return accountsOpen ? <section className="garage-offer"><strong>{garageLabel(car)}</strong><p>Add it to your Garage for quick checkout. Next time there’s no need to scan it.</p>
    <Link className={className} href="/auth/sign-in?next=%2Fgarage">Sign in or create an account</Link></section> : null;
  if (garage.status !== "ready" || (!added && garage.cars.some(saved => sameGarageCar(saved, car)))) return null;
  return <section className="garage-offer"><strong>{garageLabel(car)}</strong><AddToGarage car={car} garage={garage} add={add} className={className} onAdded={() => { setAdded(true); onAdded?.(); }}/></section>;
}
