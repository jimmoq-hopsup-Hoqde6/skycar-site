"use client";

import { useCallback, useEffect, useState } from "react";

const current = () => window.location.hash.slice(1);

/**
 * Keeps the current step in the page address (#offers, #time…), so the phone's Back button goes back
 * one step instead of leaving Skycar. An empty step is the first screen.
 */
export function useStep(): [string, (step: string) => void] {
  const [step, setStep] = useState("");
  useEffect(() => {
    // A reload loses the photos and choices held in the page, so it starts again from the first screen.
    if (current()) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    const sync = () => setStep(current());
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const go = useCallback((next: string) => {
    window.history.pushState(null, "", next ? `#${next}` : window.location.pathname + window.location.search);
    setStep(next);
  }, []);
  return [step, go];
}
