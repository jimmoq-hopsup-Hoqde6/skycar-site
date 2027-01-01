import { SOUND_SETTING as SETTING } from "./launch";

// Plays the Skycar sounds: the opening signature, and the short one for a technician's reply. Phones only allow sound after the person touches the screen, and a phone
// on silent stays silent.
const FILES = { signature: "/sounds/signature.mp3", reply: "/sounds/reply.mp3" } as const;
export type SoundName = keyof typeof FILES;
// How much of the start may be missed while the file is still arriving. The rest then plays in step with the light.
const MISSED: Record<SoundName, number> = { signature: 3, reply: 1 };

let context: AudioContext | null = null;
const loaded = new Map<SoundName, Promise<AudioBuffer | null>>();
// The same files, for a player like a video's.
const clips = new Map<SoundName, string>();
type Playing = { stop: () => void; position: () => number };
let playing: Playing | null = null;

export function soundOn(): boolean {
  try { return localStorage.getItem(SETTING) !== "off"; } catch { return true; }
}
export function setSoundOn(on: boolean) {
  try { localStorage.setItem(SETTING, on ? "on" : "off"); } catch { /* The choice lasts for this visit only. */ }
  if (!on) stopSound();
}

function audio(): AudioContext | null {
  if (!context && typeof AudioContext !== "undefined") { try { context = new AudioContext(); } catch { return null; } }
  return context;
}

export function prepareSound(name: SoundName): Promise<AudioBuffer | null> {
  const ready = loaded.get(name);
  if (ready) return ready;
  const loading = (async () => {
    try {
      const response = await fetch(FILES[name]);
      if (response.ok) {
        const bytes = await response.arrayBuffer();
        clips.set(name, URL.createObjectURL(new Blob([bytes], { type: "audio/mpeg" })));
        // Unpacked apart from the audio that plays it, because that may be replaced in between.
        if (typeof OfflineAudioContext !== "undefined") return await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes);
      }
    } catch { /* Tried again next time. */ }
    loaded.delete(name); return null;
  })();
  loaded.set(name, loading);
  return loading;
}

/** Whether the browser lets sound play before the person touches the screen. */
export async function soundAllowedNow(): Promise<boolean> {
  const ctx = audio();
  if (!ctx) return false;
  await Promise.race([ctx.resume().catch(() => {}), new Promise(done => setTimeout(done, 250))]);
  return ctx.state === "running";
}

/** Call it from a tap, so a sound that comes later by itself is allowed. */
export function unlockSound() {
  const ctx = audio();
  if (ctx && ctx.state !== "running") void ctx.resume().catch(() => {});
}

export function stopSound() {
  const last = playing; playing = null; last?.stop();
}

/** How far the sound has really got, in seconds: 0 while it is still on its way, null when nothing is playing. */
export const soundPosition = (): number | null => playing?.position() ?? null;

// A player needs a moment before it is heard, on an iPhone often a few tenths of a second. The light waits for it. If the
// light had to go ahead (`lightAt` says how far it is), the sound joins in there, or stays out when it is far too late.
function follow(clip: HTMLAudioElement, name: SoundName, lightAt: () => number) {
  let heard = !clip.paused && clip.currentTime > 0;
  const mine: Playing = { stop: () => clip.pause(), position: () => heard ? clip.currentTime : 0 };
  const over = () => { if (playing === mine) playing = null; };
  playing = mine;
  if (!heard) clip.addEventListener("playing", () => {
    const at = lightAt();
    if (at > MISSED[name]) { clip.pause(); return; }
    if (at > .1) clip.currentTime = at;
    heard = true;
  }, { once: true });
  clip.addEventListener("ended", over); clip.addEventListener("pause", over);
  return mine;
}

/** Plays a sound the way a video plays, for a touch. An iPhone then lets it be heard where it mutes a page's own sounds. */
export function playTouched(name: SoundName, lightAt: () => number = () => 0) {
  if (!soundOn()) return;
  stopSound();
  const clip = new Audio(clips.get(name) ?? FILES[name]), mine = follow(clip, name, lightAt);
  clip.play().catch(() => { if (playing === mine) { playing = null; void playSound(name, lightAt); } });
}

/** A touch before the app had loaded: the small script in the page (launch.ts) has started the sound. True if it is there to follow. */
export function soundFromFirstTouch(lightAt: () => number): boolean {
  const clip = (window as { skycarFirstSound?: HTMLAudioElement }).skycarFirstSound;
  if (!clip || clip.error || clip.ended) return false;
  follow(clip, "signature", lightAt);
  return true;
}

/** Starts a sound. Call it straight from a tap; it never delays or stops what the tap does. */
export async function playSound(name: SoundName, lightAt?: () => number): Promise<void> {
  if (!soundOn()) return;
  const asked = performance.now();
  // An iPhone can leave audio that was set up before the touch stuck, for example after a call. Set up in the touch, it plays.
  if (context && context.state !== "running") { const old = context; context = null; void old.close().catch(() => {}); }
  const ctx = audio();
  if (!ctx) return;
  if (ctx.state !== "running") void ctx.resume().catch(() => {});
  stopSound();
  const coming: Playing = { stop: () => {}, position: () => 0 };
  playing = coming;
  const buffer = await prepareSound(name), late = lightAt ? lightAt() : Math.max(0, performance.now() - asked) / 1000;
  if (playing !== coming) return;
  playing = null;
  if (!buffer || late > MISSED[name] || !soundOn() || ctx !== context) return;
  const source = ctx.createBufferSource(), gain = ctx.createGain(), began = ctx.currentTime;
  source.buffer = buffer; source.connect(gain).connect(ctx.destination);
  source.start(0, late);
  const mine: Playing = {
    stop: () => { gain.gain.setTargetAtTime(0, ctx.currentTime, .06); source.stop(ctx.currentTime + .4); },
    position: () => { const since = ctx.currentTime - began - (ctx.outputLatency || 0); return since > 0 ? late + since : 0; },
  };
  source.onended = () => { if (playing === mine) playing = null; };
  playing = mine;
}
