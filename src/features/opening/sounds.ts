// Plays the Skycar sounds: the opening signature, and the short one for a technician's reply. Phones only allow sound after the person touches the screen, and a phone
// on silent stays silent.
const FILES = { signature: "/sounds/signature.mp3", reply: "/sounds/reply.mp3" } as const;
export type SoundName = keyof typeof FILES;
// Until 30 December 2026 the choice was kept as "skycar-sound". One stray tap then left the opening silent for good, with
// only a small cross to show it. So everyone starts with sound once more, and "Sound off" is now written out.
const SETTING = "skycar-sound-2";
// How much of the start may be missed while the file is still arriving. The rest then plays in step with the light.
const MISSED: Record<SoundName, number> = { signature: 3, reply: 1 };

let context: AudioContext | null = null;
const loaded = new Map<SoundName, Promise<AudioBuffer | null>>();
let playing: { source: AudioBufferSourceNode; gain: GainNode } | null = null;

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
      // Unpacked apart from the audio that plays it, because that may be replaced in between.
      if (response.ok && typeof OfflineAudioContext !== "undefined") return await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await response.arrayBuffer());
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
  if (!playing || !context) return;
  const { source, gain } = playing; playing = null;
  gain.gain.setTargetAtTime(0, context.currentTime, .06); source.stop(context.currentTime + .4);
}

/** Starts a sound. Call it straight from a tap; it never delays or stops what the tap does. */
export async function playSound(name: SoundName): Promise<void> {
  if (!soundOn()) return;
  const asked = performance.now();
  // An iPhone can leave audio that was set up before the touch stuck, for example after a call. Set up in the touch, it plays.
  if (context && context.state !== "running") { const old = context; context = null; playing = null; void old.close().catch(() => {}); }
  const ctx = audio();
  if (!ctx) return;
  if (ctx.state !== "running") void ctx.resume().catch(() => {});
  const buffer = await prepareSound(name), late = Math.max(0, performance.now() - asked) / 1000;
  if (!buffer || late > MISSED[name] || !soundOn() || ctx !== context) return;
  stopSound();
  const source = ctx.createBufferSource(), gain = ctx.createGain();
  source.buffer = buffer; source.connect(gain).connect(ctx.destination);
  source.start(0, late); playing = { source, gain };
}
