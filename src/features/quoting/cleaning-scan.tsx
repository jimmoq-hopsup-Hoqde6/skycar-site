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

export function CleaningScan({ choice, practice, prices = false }: { choice: CleaningChoice; practice: boolean; prices?: boolean }) {
  const router = useRouter();
  function onDone(car: ChosenCar | null) {
    const vehicle = carText(car);
    try { sessionStorage.setItem(QUOTE_HANDOFF_KEY, JSON.stringify({ description: CLEANING_REQUESTS[choice], ...(vehicle ? { vehicle } : {}), ...(prices && car?.style ? { size: sizeForStyle(car.style) } : {}) })); } catch { /* the form still works without it */ }
    router.push(prices ? `/care/cleaning?for=${choice}` : "/care/request?service=cleaning&from=scan");
  }
  return <div className="quote-screen"><article>
    <header><SkycarLogo/><span>{choice === "detailing" ? "Detailing" : "Car cleaning"}</span></header>
    <CarScan practice={practice} next="Yes, that’s my car" onDone={onDone}/>
  </article></div>;
}
