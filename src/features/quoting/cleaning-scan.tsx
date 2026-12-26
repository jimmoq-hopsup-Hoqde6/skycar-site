"use client";

// Cleaning and detailing: one photo of the front tells us the car and its size, then straight to the request form.

import { useRouter } from "next/navigation";
import { CLEANING_REQUESTS, type CleaningChoice } from "@/domain/care/service-choices";
import { QUOTE_HANDOFF_KEY } from "@/domain/quoting/estimate";
import { CarScan, carText, type ChosenCar } from "./car-scan";
import "./quote-screen.css";
import { SkycarLogo } from "@/components/skycar-logo";

export function CleaningScan({ choice, practice }: { choice: CleaningChoice; practice: boolean }) {
  const router = useRouter();
  function onDone(car: ChosenCar | null) {
    const vehicle = carText(car);
    try { sessionStorage.setItem(QUOTE_HANDOFF_KEY, JSON.stringify({ description: CLEANING_REQUESTS[choice], ...(vehicle ? { vehicle } : {}) })); } catch { /* the form still works without it */ }
    router.push("/care/request?service=cleaning&from=scan");
  }
  return <div className="quote-screen"><article>
    <header><SkycarLogo/><span>{choice === "detailing" ? "Detailing" : "Car cleaning"}</span></header>
    <CarScan practice={practice} next="Yes, that’s my car" onDone={onDone}/>
  </article></div>;
}
