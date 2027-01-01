"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { SkycarLogo } from "@/components/skycar-logo";
import { createSignPicture, type SignPicture } from "./sign-picture";
import { OPENING_SEEN } from "./launch";
import { REVEAL_EVENT } from "./reveal";
import { playSound, playTouched, prepareSound, setSoundOn, soundAllowedNow, soundFromFirstTouch, soundOn, soundPosition } from "./sounds";
import { BEATS, openingFrame, restingFrame } from "./timeline";
import "./opening.css";

// waiting: dark sign, "Touch to start". playing: the light runs. ready: buttons. revealing: light sweeps the page into view.
type Stage = "waiting" | "playing" | "ready" | "revealing" | "gone";
const SIGN_IN = "/auth/sign-in", AUTO_START_MS = 4500, REVEAL_MS = 1000;
const settled = BEATS.end;
// The light waits this long for the sound to be heard, so the two start together.
const WAIT_FOR_SOUND_MS = 1500;

function markSeen() { try { sessionStorage.setItem(OPENING_SEEN, "1"); } catch { /* It may show again. */ } }

export function Opening() {
  const path = usePathname(), router = useRouter();
  const [stage, setStage] = useState<Stage>("waiting");
  const [words, setWords] = useState(0);
  const [sound, setSound] = useState(true);
  const [plain, setPlain] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [shown, setShown] = useState(false);
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), first = useRef<HTMLButtonElement>(null);
  const started = useRef<number | null>(null), now = useRef<Stage>("waiting"), heard = useRef(false), target = useRef<string | null>(null);
  // While the sound plays, the light keeps its time. `since`: when the touch came. `met`: they have started together.
  const withSoundSince = useRef<{ since: number; met: boolean; waiting: boolean } | null>(null);
  const go = useCallback((next: Stage) => { now.current = next; setStage(next); }, []);

  const lightAt = useCallback(() => withSoundSince.current?.waiting || started.current === null ? 0 : (performance.now() - started.current) / 1000, []);
  const start = useCallback((withSound: boolean, touched = true) => {
    started.current = performance.now(); setWords(0); go("playing"); withSoundSince.current = null;
    if (!withSound) return;
    heard.current = true;
    if (touched) playTouched("signature", lightAt); else void playSound("signature", lightAt);
    withSoundSince.current = { since: performance.now(), met: false, waiting: true };
  }, [go, lightAt]);
  const finish = useCallback(() => { withSoundSince.current = null; started.current = performance.now() - settled * 1000; setWords(3); go("ready"); }, [go]);

  const reveal = useCallback(() => {
    if (now.current === "revealing" || now.current === "gone") return;
    started.current ??= performance.now() - settled * 1000; setWords(3); go("revealing"); markSeen();
  }, [go]);

  // Decide whether this visit starts with the opening. The small script in the page already hid or showed it.
  useEffect(() => {
    let live = true, timer: number | undefined;
    async function begin() {
      if (soundFromFirstTouch(lightAt)) { start(false); heard.current = true; withSoundSince.current = { since: performance.now(), met: false, waiting: true }; return; }
      const allowed = await soundAllowedNow();
      if (!live || now.current !== "waiting") return;
      if (allowed && soundOn()) start(true, false);
      else timer = window.setTimeout(() => { if (now.current === "waiting") start(false); }, soundOn() ? AUTO_START_MS : 300);
    }
    const setup = requestAnimationFrame(() => {
      setSound(soundOn());
      if (document.documentElement.dataset.opening !== "on") { go("gone"); return; }
      document.documentElement.dataset.openingReady = "1"; setShown(true); void prepareSound("signature");
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) finish(); else void begin();
    });
    return () => { live = false; cancelAnimationFrame(setup); window.clearTimeout(timer); };
  }, [finish, go, lightAt, start]);

  // Another screen asks for the sign, for example after signing in.
  useEffect(() => {
    const onReveal = (event: Event) => {
      event.preventDefault(); markSeen();
      // Joins the opening where the light breaks over the sign.
      withSoundSince.current = null; setLeaving(true); setShown(true); started.current = performance.now() - (BEATS.logo - .1) * 1000; setWords(3); go("ready");
    };
    // Coming back with the browser's back button must not leave the sign across the page.
    const onReturn = (event: PageTransitionEvent) => { if (event.persisted && now.current !== "gone") { setShown(false); setLeaving(false); go("gone"); } };
    window.addEventListener(REVEAL_EVENT, onReveal); window.addEventListener("pageshow", onReturn);
    return () => { window.removeEventListener(REVEAL_EVENT, onReveal); window.removeEventListener("pageshow", onReturn); };
  }, [go]);

  // Draw the sign, and bring in the words on their notes.
  const drawing = shown && stage !== "gone";
  useEffect(() => {
    if (!drawing || !canvas.current) return;
    let picture: SignPicture | null = null, frame = 0, last = 0;
    try { picture = createSignPicture(canvas.current, () => { picture = null; setPlain(true); }); } catch { picture = null; }
    setPlain(!picture);
    const began = performance.now();
    const tick = (time: number) => {
      frame = requestAnimationFrame(tick);
      const together = withSoundSince.current;
      if (together) {
        const at = soundPosition(), clock = performance.now(), behind = at ? clock - at * 1000 - (started.current ?? clock) : 0;
        if (at === null || together.met && behind > 600) { together.waiting = false; withSoundSince.current = null; } // No sound, or it has stopped for lack of signal.
        else if (at > 0) { started.current = (started.current ?? clock) + (!together.met || Math.abs(behind) > 120 ? behind : behind * .1); together.met = true; together.waiting = false; }
        else if (together.waiting && clock - together.since < WAIT_FOR_SOUND_MS) started.current = clock;
        else together.waiting = false;
      }
      const seconds = started.current === null ? 0 : (performance.now() - started.current) / 1000;
      if (now.current === "playing") {
        setWords(BEATS.words.filter(beat => seconds >= beat).length);
        if (seconds >= BEATS.buttons) go("ready");
      }
      // Once everything has settled, half the frames are enough and save battery.
      if (seconds > settled && time - last < 30) return;
      last = time;
      picture?.draw(started.current === null || withSoundSince.current?.waiting ? restingFrame((performance.now() - began) / 1000) : openingFrame(seconds));
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); picture?.dispose(); };
  }, [drawing, go]);

  // Move to the next screen, then sweep it into view once it is there.
  useEffect(() => { if (target.current && path === target.current) { target.current = null; reveal(); } }, [path, reveal]);
  useEffect(() => {
    if (stage !== "revealing" || leaving) return;
    const timer = window.setTimeout(() => { setShown(false); go("gone"); document.documentElement.dataset.opening = "off"; }, REVEAL_MS);
    return () => window.clearTimeout(timer);
  }, [stage, leaving, go]);

  // While the opening is there, the page behind it can't be reached or scrolled.
  const closed = shown && stage !== "gone" && stage !== "revealing";
  useEffect(() => {
    const others = [...document.body.children].filter(el => el instanceof HTMLElement && el !== box.current && !/^(SCRIPT|STYLE|NEXT-ROUTE-ANNOUNCER)$/.test(el.tagName)) as HTMLElement[];
    if (!closed) return;
    others.forEach(el => { el.inert = true; });
    document.documentElement.classList.add("opening-closed");
    return () => { others.forEach(el => { el.inert = false; }); document.documentElement.classList.remove("opening-closed"); };
  }, [closed, path]);
  useEffect(() => { if (stage === "ready" && !leaving) first.current?.focus({ preventScroll: true, focusVisible: false } as FocusOptions); }, [stage, leaving]);

  function open(href?: string) {
    if (stage === "revealing" || target.current) return;
    if (!href || path === href) { reveal(); return; }
    target.current = href; router.push(href);
    // A slow connection must not leave a tap unanswered.
    window.setTimeout(() => { if (target.current) { target.current = null; reveal(); } }, 900);
  }
  function touch(event: React.MouseEvent) {
    if ((event.target as HTMLElement).closest("button")) return;
    if (stage === "waiting") start(true);
    else if (stage === "playing") { if (!heard.current && soundOn()) start(true); else finish(); }
    else if (stage === "ready" && !leaving && (!heard.current && soundOn() || (event.target as HTMLElement).closest("[data-logo-place]"))) start(true);
  }
  function toggleSound() { const next = !sound; setSound(next); setSoundOn(next); if (next && stage !== "revealing") start(true); }

  if (stage === "gone" && !shown) return null;
  const inGarage = path === "/garage";
  return <div ref={box} className="opening" data-stage={stage} data-plain={plain || undefined} data-leaving={leaving || undefined} data-shown={shown || undefined}
    role="dialog" aria-modal="true" aria-label="Welcome to Skycar" onClick={touch} onKeyDown={event => { if (event.key === "Escape" && !leaving) open(); }}>
    <div className="opening-cover">
      <canvas ref={canvas} aria-hidden="true"/>
      <div className="opening-centre">
        <div className="opening-logo" data-logo-place="" role="img" aria-label="Skycar"><SkycarLogo stacked/></div>
        <p className="opening-words" aria-label="Smart. Simple. Shine.">{["Smart.", "Simple.", "Shine."].map((word, index) => <span key={word} aria-hidden="true" data-on={words > index || undefined}>{word}</span>)}</p>
      </div>
      {!leaving && <>
        {stage === "waiting" && <button type="button" className="opening-start" onClick={() => start(true)}>Touch to start</button>}
        <div className="opening-actions" inert={stage !== "ready"}>
          <button ref={first} type="button" className="opening-primary" onClick={() => open()}>{inGarage ? "Open my Garage" : "Get started"}</button>
          {!inGarage && <button type="button" className="opening-secondary" onClick={() => open(SIGN_IN)}>Sign in</button>}
        </div>
        <button type="button" className="opening-sound" aria-pressed={sound} aria-label="Sound" onClick={toggleSound}>
          {!sound && <span aria-hidden="true">Sound off</span>}
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/>{sound ? <path d="M15.5 9.5q2 2.5 0 5M18 7q4 5 0 10"/> : <path d="m16 10 4 4m0-4-4 4"/>}</svg>
        </button>
      </>}
    </div>
    <div className="opening-light" aria-hidden="true"/>
  </div>;
}

