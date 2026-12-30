import { OFF_SCREEN, type SignFrame } from "./sign-picture";

/**
 * Seconds from the start of the signature sound. public/sounds/signature.mp3 is made to land on these moments:
 * a deep sound and the light behind the sign swell together, they meet at `logo`, and each word has its own note.
 */
export const BEATS = { lap: [0.2, 2.03], logo: 2.1, words: [2.5, 2.9, 3.4], buttons: 3.6, end: 5.7 } as const;
const LAPS = 2;

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const ease = (value: number) => { const t = clamp(value); return t * t * (3 - 2 * t); };

/** The dark sign before the light starts: the metal is only just there. */
export function restingFrame(seconds: number): SignFrame {
  return { head: 0, spark: 0, lit: 0, word: OFF_SCREEN, gleam: OFF_SCREEN, rest: 1.2 + .5 * Math.sin(seconds * 1.8), haze: 0, flare: 0, time: seconds };
}

/** The sign at a moment of the opening. After the end a soft reflection crosses the metal now and then. */
export function openingFrame(seconds: number): SignFrame {
  const [from, to] = BEATS.lap, lap = clamp((seconds - from) / (to - from)), after = seconds - BEATS.logo;
  const build = clamp(seconds / BEATS.logo), hush = 1 - .8 * ease((seconds - BEATS.logo + .2) / .16);
  const shine = BEATS.words[2], idle = seconds > BEATS.end + 2 ? (seconds - BEATS.end - 2) % 8 : -1;
  const sweep = seconds >= shine && seconds < shine + 1.6 ? (seconds - shine) / 1.6 : idle >= 0 && idle < 2.4 ? idle / 2.4 : -1;
  // The light swells, holds its breath for a moment, then breaks over the sign and settles.
  const arrive = ease(after / .07);
  return {
    head: Math.min(LAPS - .0001, LAPS * Math.pow(lap, 1.9)),
    spark: ease((seconds - from) / .4),
    lit: ease((after + .04) / .3),
    word: -14 + 125 * ease((after - .12) / .8),
    gleam: sweep < 0 ? OFF_SCREEN : -90 + 190 * ease(sweep),
    rest: 1 - .7 * ease(seconds / .35) * (1 - ease(after / .3)),
    haze: after < 0 ? Math.pow(build, 2.1) * hush : arrive * (1.5 * Math.exp(-after / .55) + .16),
    flare: after < 0 ? Math.pow(build, 3) * .55 * hush : arrive * 1.5 * Math.exp(-after / .5),
    time: seconds,
  };
}
