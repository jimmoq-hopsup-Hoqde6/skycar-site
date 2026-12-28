"use client";

import { useEffect, useState } from "react";
import type { Colour } from "@/domain/vehicle/identify";
import { VIEWS, type View } from "@/domain/quoting/panels";
import { vehiclePicture, type Vehicle } from "@/domain/quoting/vehicles";

const RETRY_MS = 4000;

const files = (vehicle: Vehicle, view: View, colour: Colour | null) => {
  const picture = vehiclePicture(vehicle, view);
  return colour ? [picture, picture.replace(".webp", "-paint.webp")] : [picture];
};
const load = (src: string) => new Promise<void>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(); image.onerror = () => reject(new Error("Car picture not loaded"));
  image.src = src;
});

/**
 * Whether the car on screen has arrived, so a slow phone says "loading" instead of showing an empty box.
 * A picture that fails is tried again by itself. The other sides are fetched once this one is in.
 */
export function useCarPicture(vehicle: Vehicle, view: View, colour: Colour | null): "loading" | "ready" | "failed" {
  const wanted = `${vehicle}-${view}-${colour}`;
  const [seen, setSeen] = useState<{ key: string; state: "ready" | "failed" }>({ key: "", state: "failed" });
  useEffect(() => {
    let stopped = false, retry: ReturnType<typeof setTimeout>;
    const attempt = async () => {
      try {
        await Promise.all(files(vehicle, view, colour).map(load));
        if (stopped) return;
        setSeen({ key: wanted, state: "ready" });
        for (const side of VIEWS) if (side !== view) for (const src of files(vehicle, side, colour)) void load(src).catch(() => {});
      } catch {
        if (stopped) return;
        setSeen({ key: wanted, state: "failed" });
        retry = setTimeout(() => void attempt(), RETRY_MS);
      }
    };
    void attempt();
    return () => { stopped = true; clearTimeout(retry); };
  }, [vehicle, view, colour, wanted]);
  return seen.key === wanted ? seen.state : "loading";
}
