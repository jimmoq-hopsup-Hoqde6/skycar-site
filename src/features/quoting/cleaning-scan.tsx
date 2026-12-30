"use client";

// Cleaning and detailing: one photo of the front tells us the car and its size, then to the prices, or straight to the
// request form while price lists are off.

import { useRouter } from "next/navigation";
import { sizeForStyle } from "@/domain/care/cleaning.mjs";
import { CLEANING_REQUESTS, type CleaningChoice } from "@/domain/care/service-choices";
import { QUOTE_HANDOFF_KEY } from "@/domain/quoting/estimate";
import { CarScan, carText, type ChosenCar } from "./car-scan";
import "./quote-screen.css";
import { SkycarLogo } from "@/components/skycar-logo";

export function CleaningScan({ choice, practice, prices = false, carId, wish = "" }: { carId?: string; /** The package and rhythm chosen before the scan, as address parameters. */ wish?: string; choice: CleaningChoice; practice: boolean; prices?: boolean }) {
  const router = useRouter();
  function onDone(car: ChosenCar | null, automatic = false) {
    const vehicle = carText(car);
    try { sessionStorage.setItem(QUOTE_HANDOFF_KEY, JSON.stringify({ description: CLEANING_REQUESTS[choice], ...(vehicle ? { vehicle } : {}), ...(car?.vehicleId ? { vehicle_id: car.vehicleId } : {}), ...(prices && car?.style ? { size: sizeForStyle(car.style) } : {}) })); } catch { /* the form still works without it */ }
    // A car chosen without a tap leaves no step behind, or the phone's Back button would only come straight back.
    router[automatic ? "replace" : "push"](prices ? `/care/cleaning?for=${choice}${wish}` : "/care/request?service=cleaning&from=scan");
  }
  return <div className="quote-screen"><article>
    <header><SkycarLogo/><span>{choice === "detailing" ? "Detailing" : "Car cleaning"}</span></header>
    <CarScan practice={practice} next="Yes, that’s my car" carId={carId} onDone={onDone}/>
  </article></div>;
}
