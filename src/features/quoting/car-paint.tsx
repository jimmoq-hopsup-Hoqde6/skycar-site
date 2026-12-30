"use client";

import type { Colour } from "@/domain/vehicle/identify";
import type { Vehicle } from "@/domain/quoting/vehicles";
import type { View } from "@/domain/quoting/panels";
import { carFiles, useCarPicture } from "./use-car-picture";

// Each car picture has a matching "-paint" picture: only its painted panels, in grey, see-through everywhere else.
// The greys are swapped for these four shades, from deepest shadow to brightest reflection.
export const PAINTS: Record<Colour, readonly [string, string, string, string]> = {
  white: ["#4b5157", "#a3a9ad", "#e6e8e9", "#ffffff"], black: ["#020203", "#0c0d0f", "#1d1f22", "#c9ced3"],
  silver: ["#33373b", "#83898e", "#c0c5c9", "#ffffff"], grey: ["#121416", "#3d4246", "#6d7378", "#eef1f3"],
  blue: ["#03091c", "#0c2a63", "#1d4fa3", "#d6e6ff"], red: ["#1c0204", "#6d0a10", "#b3151d", "#ffd0cb"],
  green: ["#04120b", "#12402a", "#25694a", "#d8f2e4"], yellow: ["#3a2a00", "#a87c04", "#efc11c", "#fff7d2"],
  orange: ["#2e0e00", "#9a3c04", "#e2661a", "#ffe6d3"], brown: ["#120a06", "#3f2718", "#6b452d", "#f0dfd2"],
  beige: ["#3a3226", "#8d8069", "#cdbfa3", "#fffaf0"], purple: ["#0f0519", "#3b1a5c", "#653394", "#eadcfb"],
};
const channel = (colour: Colour, start: number) => PAINTS[colour].map(shade => (parseInt(shade.slice(start, start + 2), 16) / 255).toFixed(3)).join(" ");

/**
 * The car picture in the customer's colour, or as photographed when the colour isn't known. Goes inside a 1000 x 562.5 svg.
 * A coloured car appears only once its paint has arrived: the car as photographed is another colour, so it is never shown instead.
 */
export function CarPicture({ vehicle, view, colour, id, cutOut }: { vehicle: Vehicle; view: View; colour: Colour | null; id: string; cutOut?: boolean }) {
  const [picture, paint] = carFiles(vehicle, view, colour !== null, cutOut), size = { width: 1000, height: 562.5 };
  const ready = useCarPicture(vehicle, view, colour, false, cutOut) === "ready";
  if (!colour) return <image href={picture} {...size}/>;
  return <g data-colour={colour} data-ready={ready ? "yes" : undefined}>{ready && <>
    <defs><filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB"><feComponentTransfer>
      <feFuncR type="table" tableValues={channel(colour, 1)}/><feFuncG type="table" tableValues={channel(colour, 3)}/><feFuncB type="table" tableValues={channel(colour, 5)}/>
    </feComponentTransfer></filter></defs>
    <image href={picture} {...size}/><image href={paint} {...size} filter={`url(#${id})`}/>
  </>}</g>;
}
