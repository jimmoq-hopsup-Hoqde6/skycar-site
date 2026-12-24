import { OFF_SCREEN, type DoorFrame } from "./door-picture";

/** Seconds from the start of the signature sound. The notes in public/sounds/signature.mp3 land on these moments. */
export const BEATS = { lap: [0.05, 1.55], logo: 1.55, words: [1.6, 2.05, 2.75], buttons: 3.0, end: 4.4 } as const;

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const ease = (value: number) => { const t = clamp(value); return t * t * (3 - 2 * t); };

/** The dark door before the light starts: the metal is only just there. */
export function restingFrame(seconds: number): DoorFrame {
  return { head: 0, spark: 0, lit: 0, word: OFF_SCREEN, gleam: OFF_SCREEN, rest: 1.2 + .5 * Math.sin(seconds * 1.8) };
}

/** The door at a moment of the opening. After the end a soft reflection crosses the metal now and then. */
export function openingFrame(seconds: number): DoorFrame {
  const [from, to] = BEATS.lap, lap = clamp((seconds - from) / (to - from));
  const idle = seconds > 7 ? (seconds - 7) % 8 : -1;
  const sweep = seconds >= BEATS.words[2] && seconds < BEATS.words[2] + 1.6 ? (seconds - BEATS.words[2]) / 1.6 : idle >= 0 && idle < 2.4 ? idle / 2.4 : -1;
  return {
    head: Math.min(.9999, lap * lap * (3 - 2 * lap) * .45 + lap * .55),
    spark: ease(seconds / .25),
    lit: ease((seconds - BEATS.logo + .15) / .9),
    word: -14 + 125 * ease((seconds - BEATS.logo) / .9),
    gleam: sweep < 0 ? OFF_SCREEN : -90 + 190 * ease(sweep),
    rest: 1,
  };
}
