"use client";

// "Add to your Garage for quick checkout", offered for the car the customer just scanned.

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { garageLabel, sameGarageCar, type GarageCar } from "@/domain/garage/car-looks";
import { ApiError } from "./types";
import { rememberScannedCar, scannedCar, useGarageCars, type GarageCars } from "./use-garage-cars";
import { ownPhotoFile, sendOwnPhoto } from "./own-photo";
import "./add-scanned-car.css";

/** `photo` is the front photo the customer just took. It is only saved when they ask for it. */
export function AddToGarage({ car, photo, garage, add, className, onAdded }: { car: GarageCar; photo?: File | null; garage: GarageCars; add: ReturnType<typeof useGarageCars>["add"]; className?: string; onAdded?: () => void }) {
  const [state, setState] = useState<"idle" | "saving" | "added">("idle");
  const [problem, setProblem] = useState("");
  const key = useRef<string | null>(null);
  const [saved, setSaved] = useState<{ id: string; accountId: string } | null>(null);
  if (state === "added") return <>
    <p className="garage-added" role="status">✓ Added to your Garage. Next time, just pick it.</p>
    {photo && saved && <KeepPhoto photo={photo} vehicleId={saved.id} accountId={saved.accountId} className={className}/>}
  </>;
  if (garage.status !== "ready" || garage.cars.some(saved => sameGarageCar(saved, car))) return null;
  const { accountId } = garage;
  async function save() {
    setState("saving"); setProblem("");
    key.current ??= crypto.randomUUID();
    try { setSaved({ id: (await add(car, accountId, key.current)).id, accountId }); rememberScannedCar(null); setState("added"); onAdded?.(); }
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

function KeepPhoto({ photo, vehicleId, accountId, className }: { photo: File; vehicleId: string; accountId: string; className?: string }) {
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const ready = useRef<{ photo: File; key: string } | null>(null);
  if (state === "saved") return <p className="garage-added" role="status">✓ Your photo is in your Garage.</p>;
  async function keep() {
    setState("saving");
    try { ready.current ??= { photo: await ownPhotoFile(photo), key: crypto.randomUUID() }; await sendOwnPhoto(vehicleId, accountId, ready.current.photo, ready.current.key); setState("saved"); }
    catch { setState("failed"); }
  }
  return <div className="garage-add">
    <button type="button" className={className} disabled={state === "saving"} onClick={() => void keep()}>{state === "saving" ? "Saving your photo…" : "Use this photo in your Garage"}</button>
    {state === "failed" ? <p role="alert">We couldn’t save your photo just now. Please try again.</p> : <p className="garage-private">Only you will see it there.</p>}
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
