"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { SkycarLogo } from "@/components/skycar-logo";
import { DOOR_EVENT } from "./door";
import { createDoorPicture, type DoorPicture } from "./door-picture";
import { OPENING_SEEN } from "./launch";
import { playSound, prepareSound, setSoundOn, soundAllowedNow, soundOn, stopSound } from "./sounds";
import { BEATS, openingFrame, restingFrame } from "./timeline";
import "./opening.css";

// waiting: dark door, "Touch to start". playing: the light runs. ready: buttons. lifting: the door goes up.
type Stage = "waiting" | "playing" | "ready" | "lifting" | "gone";
const SIGN_IN = "/auth/sign-in", AUTO_START_MS = 4500, LIFT_MS = 2100;
const settled = 5;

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
  const go = useCallback((next: Stage) => { now.current = next; setStage(next); }, []);

  const start = useCallback((withSound: boolean) => {
    started.current = performance.now(); setWords(0); go("playing");
    if (withSound) { heard.current = true; void playSound("signature"); }
  }, [go]);
  const finish = useCallback(() => { started.current = performance.now() - settled * 1000; setWords(3); go("ready"); }, [go]);

  const lift = useCallback(() => {
    if (now.current === "lifting" || now.current === "gone") return;
    started.current ??= performance.now() - settled * 1000; setWords(3); go("lifting"); markSeen();
  }, [go]);

  // Decide whether this visit starts with the door closed. The small script in the page already hid or showed it.
  useEffect(() => {
    let live = true, timer: number | undefined;
    async function begin() {
      const allowed = await soundAllowedNow();
      if (!live || now.current !== "waiting") return;
      if (allowed && soundOn()) start(true);
      else timer = window.setTimeout(() => { if (now.current === "waiting") start(false); }, soundOn() ? AUTO_START_MS : 300);
    }
    const setup = requestAnimationFrame(() => {
      setSound(soundOn());
      if (document.documentElement.dataset.opening !== "on") { go("gone"); return; }
      setShown(true); void prepareSound("signature"); void prepareSound("engine");
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) finish(); else void begin();
    });
    return () => { live = false; cancelAnimationFrame(setup); window.clearTimeout(timer); };
  }, [finish, go, start]);

  // Another screen asks for the door, for example after signing in.
  useEffect(() => {
    const onDoor = (event: Event) => {
      event.preventDefault(); markSeen();
      setLeaving(true); setShown(true); started.current = performance.now() - settled * 1000; setWords(3); go("ready");
      void playSound("engine");
      window.setTimeout(() => go("lifting"), 260);
      // Loading the next page cuts sound off, so let the engine fade just before.
      window.setTimeout(stopSound, 1350);
    };
    // Coming back with the browser's back button must not leave the door across the page.
    const onReturn = (event: PageTransitionEvent) => { if (event.persisted && now.current !== "gone") { setShown(false); setLeaving(false); go("gone"); } };
    window.addEventListener(DOOR_EVENT, onDoor); window.addEventListener("pageshow", onReturn);
    return () => { window.removeEventListener(DOOR_EVENT, onDoor); window.removeEventListener("pageshow", onReturn); };
  }, [go]);

  // Draw the door, and bring in the words on their notes.
  const drawing = shown && stage !== "gone";
  useEffect(() => {
    if (!drawing || !canvas.current) return;
    let picture: DoorPicture | null = null, frame = 0, last = 0;
    try { picture = createDoorPicture(canvas.current, () => { picture = null; setPlain(true); }); } catch { picture = null; }
    setPlain(!picture);
    const began = performance.now();
    const tick = (time: number) => {
      frame = requestAnimationFrame(tick);
      const seconds = started.current === null ? 0 : (performance.now() - started.current) / 1000;
      if (now.current === "playing") {
        setWords(BEATS.words.filter(beat => seconds >= beat).length);
        if (seconds >= BEATS.buttons) go("ready");
      }
      // Once everything has settled, half the frames are enough and save battery.
      if (seconds > settled && time - last < 30) return;
      last = time;
      picture?.draw(started.current === null ? restingFrame((performance.now() - began) / 1000) : openingFrame(seconds));
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); picture?.dispose(); };
  }, [drawing, go]);

  // Move to the screen behind the door, then lift once it is there.
  useEffect(() => { if (target.current && path === target.current) { target.current = null; lift(); } }, [path, lift]);
  useEffect(() => {
    if (stage !== "lifting" || leaving) return;
    const timer = window.setTimeout(() => { setShown(false); go("gone"); document.documentElement.dataset.opening = "off"; }, LIFT_MS);
    return () => window.clearTimeout(timer);
  }, [stage, leaving, go]);

  // While the door is closed, the page behind it can't be reached or scrolled.
  const closed = shown && stage !== "gone" && stage !== "lifting";
  useEffect(() => {
    const others = [...document.body.children].filter(el => el instanceof HTMLElement && el !== box.current && !/^(SCRIPT|STYLE|NEXT-ROUTE-ANNOUNCER)$/.test(el.tagName)) as HTMLElement[];
    if (!closed) return;
    others.forEach(el => { el.inert = true; });
    document.documentElement.classList.add("opening-closed");
    return () => { others.forEach(el => { el.inert = false; }); document.documentElement.classList.remove("opening-closed"); };
  }, [closed, path]);
  useEffect(() => { if (stage === "ready" && !leaving) first.current?.focus({ preventScroll: true, focusVisible: false } as FocusOptions); }, [stage, leaving]);

  function open(href?: string) {
    if (stage === "lifting" || target.current) return;
    void playSound("engine");
    if (!href || path === href) { lift(); return; }
    target.current = href; router.push(href);
    // A slow connection must not leave a tap unanswered.
    window.setTimeout(() => { if (target.current) { target.current = null; lift(); } }, 900);
  }
  function touch(event: React.MouseEvent) {
    if ((event.target as HTMLElement).closest("button")) return;
    if (stage === "waiting") start(true);
    else if (stage === "playing") { if (!heard.current && soundOn()) start(true); else finish(); }
    else if (stage === "ready" && !leaving && (event.target as HTMLElement).closest("[data-logo-place]")) start(true);
  }
  function toggleSound() { const next = !sound; setSound(next); setSoundOn(next); if (next && stage !== "lifting") start(true); }

  if (stage === "gone" && !shown) return null;
  const inGarage = path === "/garage";
  return <div ref={box} className="opening" data-stage={stage} data-plain={plain || undefined} data-leaving={leaving || undefined} data-shown={shown || undefined}
    role="dialog" aria-modal="true" aria-label="Welcome to Skycar" onClick={touch} onKeyDown={event => { if (event.key === "Escape" && !leaving) open(); }}>
    <div className="opening-light" aria-hidden="true"/>
    <div className="opening-door">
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
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z"/>{sound ? <path d="M15.5 9.5q2 2.5 0 5M18 7q4 5 0 10"/> : <path d="m16 10 4 4m0-4-4 4"/>}</svg>
        </button>
      </>}
    </div>
  </div>;
}

