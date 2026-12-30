"use client";

// Fills in a car's colour from a photo of it, so nobody has to choose it from a list. The customer can still change it.

import { useEffect, useRef, useState } from "react";
import type { Colour } from "@/domain/vehicle/identify";
import { PHOTO_TYPES } from "@/features/garage/own-photo";
import { readLooks } from "./identify-car";

/**
 * `field` must stay on the page while the camera is open: a photo chosen from an input that is gone would be lost.
 * A second photo, or `forget`, makes a late answer to the first one count for nothing.
 */
export function useColourPhoto(onColour: (colour: Colour) => void) {
  const input = useRef<HTMLInputElement>(null), attempt = useRef(0), report = useRef(onColour);
  const [state, setState] = useState<"idle" | "reading" | "read" | "unknown">("idle");
  useEffect(() => { report.current = onColour; });
  useEffect(() => () => { attempt.current++; }, []);
  async function read(photo: File) {
    const mine = ++attempt.current;
    setState("reading");
    const colour = await readLooks(photo).then(looks => looks.colour, () => null);
    if (mine !== attempt.current) return;
    if (colour) report.current(colour);
    setState(colour ? "read" : "unknown");
  }
  return {
    choose: () => input.current?.click(), reading: state === "reading",
    forget: () => { attempt.current++; setState("idle"); },
    note: state === "read" ? "Colour taken from your photo. Change it if it’s not right." : state === "unknown" ? "We couldn’t tell the colour from that photo. Please choose it." : "",
    field: <input ref={input} type="file" accept={PHOTO_TYPES} hidden aria-label="Photo for the colour" onChange={event => {
      const photo = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (photo) void read(photo);
    }}/>,
  };
}
