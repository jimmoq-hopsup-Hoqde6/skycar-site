"use client";

import { useEffect, useState } from "react";
import type { Colour } from "@/domain/vehicle/identify";
import { VIEWS, type View } from "@/domain/quoting/panels";
import { vehiclePicture, type Vehicle } from "@/domain/quoting/vehicles";

const RETRY_MS = 4000;

/** The car as photographed, plus its paint when a colour is asked for. `cutOut` is the car without its grey studio, made for the "right" view only. */
export const carFiles = (vehicle: Vehicle, view: View, painted: boolean, cutOut = false) => {
  const picture = cutOut ? vehiclePicture(vehicle, view).replace(".webp", "-cut.webp") : vehiclePicture(vehicle, view);
  return painted ? [picture, picture.replace(".webp", "-paint.webp")] : [picture];
};
// Pictures that have arrived, kept so that a car seen before is drawn at once, without a blank moment.
const arrived = new Map<string, HTMLImageElement>();
const load = (src: string) => arrived.has(src) ? Promise.resolve() : new Promise<void>((resolve, reject) => {
  const image = new Image();
  image.onload = () => { arrived.set(src, image); resolve(); }; image.onerror = () => reject(new Error("Car picture not loaded"));
  image.src = src;
});

/**
 * Whether the car on screen has arrived, so a slow phone says "loading" instead of showing an empty box.
 * A picture that fails is tried again by itself. With `sides`, the car's other sides are fetched once this one is in.
 */
export function useCarPicture(vehicle: Vehicle, view: View, colour: Colour | null, sides = false, cutOut = false): "loading" | "ready" | "failed" {
  const painted = colour !== null, wanted = `${vehicle}-${view}-${painted}-${cutOut}`;
  const [seen, setSeen] = useState<{ key: string; state: "ready" | "failed" }>({ key: "", state: "failed" });
  useEffect(() => {
    let stopped = false, retry: ReturnType<typeof setTimeout>;
    const attempt = async () => {
      try {
        await Promise.all(carFiles(vehicle, view, painted, cutOut).map(load));
        if (stopped) return;
        setSeen({ key: wanted, state: "ready" });
        if (sides) for (const side of VIEWS) if (side !== view) for (const src of carFiles(vehicle, side, painted)) void load(src).catch(() => {});
      } catch {
        if (stopped) return;
        setSeen({ key: wanted, state: "failed" });
        retry = setTimeout(() => void attempt(), RETRY_MS);
      }
    };
    void attempt();
    return () => { stopped = true; clearTimeout(retry); };
  }, [vehicle, view, painted, sides, cutOut, wanted]);
  if (carFiles(vehicle, view, painted, cutOut).every(src => arrived.has(src))) return "ready";
  return seen.key === wanted ? seen.state : "loading";
}
