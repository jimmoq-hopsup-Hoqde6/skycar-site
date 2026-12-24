import { OFF_SCREEN, type DoorFrame } from "./door-picture";

/** Seconds from the start of the signature sound. The notes in public/sounds/signature.mp3 land on these moments. */
export const BEATS = { lap: [0.05, 1.55], logo: 1.55, words: [1.6, 2.05, 2.75], buttons: 3.0, end: 4.4 } as const;

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const ease = (value: number) => { const t = clamp(value); return t * t * (3 - 2 * t); };

/** The dark door before the light starts: a faint breath along the logo's edges. */
export function restingFrame(seconds: number): DoorFrame {
  return { head: 0, spark: 0, lit: 0, word: OFF_SCREEN, gleam: OFF_SCREEN, halo: 0, breath: 1 + .6 * Math.sin(seconds * 2.2) };
}

/** The door at a moment of the opening. After the end it only gleams now and then. */
export function openingFrame(seconds: number): DoorFrame {
  const [from, to] = BEATS.lap, lap = clamp((seconds - from) / (to - from));
  const pulse = .12 * Math.exp(-Math.max(0, seconds - BEATS.words[2]) * 1.6) * ease((seconds - BEATS.words[2]) / .12);
  const idle = seconds > 7 ? ((seconds - 7) % 7) : -1;
  const sweep = seconds >= BEATS.words[2] && seconds < BEATS.words[2] + 1.2 ? (seconds - BEATS.words[2]) / 1.2 : idle >= 0 && idle < 1.8 ? idle / 1.8 : -1;
  return {
    head: Math.min(.9999, lap * lap * (3 - 2 * lap) * .45 + lap * .55),
    spark: ease(seconds / .18) * (1 - ease((seconds - to) / .4)),
    lit: ease((seconds - BEATS.logo + .05) / .5),
    word: -8 + 115 * ease((seconds - BEATS.logo + .05) / .75),
    gleam: sweep < 0 ? OFF_SCREEN : -20 + 160 * ease(sweep),
    halo: ease((seconds - BEATS.logo + .05) / .7) + pulse * 3,
    breath: 1 - ease(seconds / .3),
  };
}
