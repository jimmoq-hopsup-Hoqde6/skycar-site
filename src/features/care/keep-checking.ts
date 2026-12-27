"use client";
// Weak signal: ask again by itself until the answer is known (docs/WEAK_SIGNAL.md).
import { useEffect, useRef, useState } from 'react';

const WAITS = [4, 6, 10, 15, 20, 30], TRIES = 60;

/** While `active`, repeats `check` with growing pauses, and straight away when the signal or the customer comes back. */
export function useKeepChecking(active: boolean, check: () => unknown) {
  const latest = useRef(check);
  useEffect(() => { latest.current = check; });
  useEffect(() => {
    if (!active) return;
    let over = false, running = false, tries = 0, timer = 0;
    const plan = () => { if (!over && tries < TRIES) timer = window.setTimeout(() => void run(), WAITS[Math.min(tries, WAITS.length - 1)] * 1000); };
    async function run() {
      window.clearTimeout(timer);
      if (over || running) return;
      // Nothing can arrive now. The listeners below start again.
      if (!navigator.onLine || document.visibilityState !== 'visible') return;
      running = true; tries++;
      try { await latest.current(); } catch { /* asked again */ } finally { running = false; plan(); }
    }
    const back = () => { if (document.visibilityState === 'visible') { tries = 0; void run(); } };
    plan();
    window.addEventListener('online', back); document.addEventListener('visibilitychange', back);
    return () => { over = true; window.clearTimeout(timer); window.removeEventListener('online', back); document.removeEventListener('visibilitychange', back); };
  }, [active]);
}

/** True once `busy` has lasted longer than a good connection needs. */
export function useSlow(busy: boolean, after = 6000) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = window.setTimeout(() => setSlow(true), after);
    return () => { window.clearTimeout(timer); setSlow(false); };
  }, [busy, after]);
  return busy && slow;
}
