"use client";

// Customer damage quote screen (#205): rotate the car, tap damaged panels, add photos, watch the
// photo scan, then see a preliminary estimate from the separate AI quoting service.
// Design: docs/ai-quoting/skycar-repair-analysis.html (PR #201).

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  FAMILIES, PART_OPTIONS, PDR_ONLY, VIEWS, VIEW_NAMES, areaName, groupMembers, homeView, isPart,
  parentPart, partLabel, photoSteps, shapesFor, shortName, type View,
} from "@/domain/quoting/panels";
import { VEHICLES, VEHICLE_NAMES, shapePlacement, vehiclePicture, vehicleShapes, vehicleWording, type Vehicle } from "@/domain/quoting/vehicles";
import type { SupportContact } from "@/domain/care/support-contact";
import type { DemoJob } from "@/domain/quoting/demo";
import { QUOTE_HANDOFF_KEY, formatRange, type Damage, type Estimate } from "@/domain/quoting/estimate";
import { AftercareNote } from "@/features/care/journey/aftercare";
import { CarPicture } from "./car-paint";
import { CarScan, carText, type ChosenCar } from "./car-scan";
import { DamageSpot, withRing, type Spot } from "./damage-spot";
import { DemoJourney, isDemoStep } from "./demo-journey";
import { QuoteArea, type Place } from "./quote-area";
import { useStep } from "./use-step";
import { PhotoCheck, checkPhoto, type PhotoCheckState } from "./photo-check";
import { holdPhotos } from "./photo-handoff";
import { PHOTO_VIEWS, viewLabel } from "@/domain/quoting/repair-photos";
import { MAX_AREAS } from "@/domain/quoting/estimate";
import "./quote-screen.css";
import "./demo-journey.css";
import { SkycarLogo } from "@/components/skycar-logo";

type Photo = { name: string; url: string; file?: File; check?: PhotoCheckState; spot?: Spot };
type Area = { id: string; panel: string; parts: string[]; number: number; damage: Damage; photos: Record<string, Photo> };
type Outcome = { kind: "estimate"; estimate: Estimate } | { kind: "unavailable"; message: string };

const SAMPLE_PHOTO = "/images/quote-sample-scratch.webp";
const SCENE_W = 1000, SCENE_H = 562.5;
const MIN_SCAN_MS = 2600;
/** A photo check usually takes 3 to 7 seconds. After this the estimate goes ahead without it. */
const MAX_CHECK_WAIT_MS = 20_000;
const LESSON_KEY = "skycar-quote.panel-tap.learned.v1";

const photoCount = (area: Area) => Object.keys(area.photos).length;

/** Only real photos: checks the file's first bytes, not just its name. */
async function isPhoto(file: File) {
  if (!file.size || file.size > 25 * 1024 * 1024) return false;
  const bytes = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  const ascii = String.fromCharCode(...bytes);
  const starts = (...values: number[]) => values.every((v, i) => bytes[i] === v);
  if (starts(255, 216, 255) || starts(137, 80, 78, 71) || /^GIF8[79]a/.test(ascii)) return true;
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return true;
  if (ascii.slice(4, 8) === "ftyp") return /avif|avis|heic|heix|heim|heis|hevc|hevx|mif1|msf1/.test(ascii.slice(8));
  return false;
}

function areaTitle(vehicle: Vehicle, area: Area, all: Area[]) {
  const base = vehicleWording(vehicle, areaName(area.panel, area.parts));
  return all.some(other => other.panel === area.panel && other.id !== area.id && other.parts.length) ? `${base} · mark ${area.number}` : base;
}

export function QuoteScreen({ demo = false, photoScan = false, carScan = "off", wanted = "unsure", supportContact = null, warranty = false }: { demo?: boolean; photoScan?: boolean; carScan?: "off" | "practice" | "on"; wanted?: Damage; supportContact?: SupportContact | null; warranty?: boolean }) {
  const router = useRouter();
  const [step, go] = useStep();
  const [vehicle, setVehicle] = useState<Vehicle>("suv");
  const [car, setCar] = useState<ChosenCar | null>(null);
  const [area, setArea] = useState<Place | null>(null);
  const [askingPlace, setAskingPlace] = useState(false);
  const [findingCar, setFindingCar] = useState(carScan !== "off");
  const [view, setView] = useState<View>("right");
  const [zoom, setZoom] = useState(1);
  const [focus, setFocus] = useState<[number, number]>([SCENE_W / 2, SCENE_H / 2]);
  const [photoFirst, setPhotoFirst] = useState(photoScan);
  const [areas, setAreas] = useState<Area[]>([]);
  const [activeId, setActiveId] = useState("");
  const [sourceOpen, setSourceOpen] = useState(false);
  const [help, setHelp] = useState("");
  const [scanning, setScanning] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // The address holds the step, so the phone's Back button moves one step back. Without a result to
  // show (for example after going back and changing the damage) the customer sees the first screen.
  const stage = scanning ? "scanning" : !outcome || !step ? (findingCar ? "car" : askingPlace ? "place" : "capture") : demo && isDemoStep(step) ? "demo" : "estimate";
  const [lesson, setLesson] = useState(false);
  const [swiped, setSwiped] = useState(false);
  const serial = useRef(0);
  const sending = useRef(false);
  const press = useRef<[number, number, number, number] | null>(null);
  const scene = useRef<SVGSVGElement>(null);
  const addPhoto = useRef<HTMLButtonElement>(null);
  const partSelect = useRef<HTMLSelectElement>(null);
  const urls = useRef(new Set<string>());
  /** Each photo's check by its preview address, so the estimate can wait for the ones still running. */
  const checks = useRef(new Map<string, Promise<PhotoCheckState>>());

  const selected = useMemo(() => areas.filter(area => area.parts.length), [areas]);
  const active = areas.find(area => area.id === activeId);
  const picked = useMemo(() => new Set(selected.flatMap(area => area.parts)), [selected]);
  const missing = selected.filter(area => !(area.photos.wide && area.photos.close) && !(demo && area.photos.wide?.url === SAMPLE_PHOTO));
  const displayName = (area: Area, all: Area[]) => areaTitle(vehicle, area, all);
  const demoJob = useMemo<DemoJob>(() => {
    const estimate = outcome?.kind === "estimate" ? outcome.estimate : null;
    return {
      vehicle: car?.label ?? VEHICLE_NAMES[vehicle],
      lines: selected.map(area => ({ label: areaTitle(vehicle, area, selected), detail: area.damage === "unsure" ? "Damage type not sure" : area.damage === "dent" ? "Dent repair" : "Scratch repair", cents: null })),
      low_cents: estimate?.low_cents ?? null, high_cents: estimate?.high_cents ?? null,
    };
  }, [car, outcome, selected, vehicle]);

  // Each stage starts at the top of the screen.
  useEffect(() => { window.scrollTo({ top: 0 }); }, [stage]);

  // Release photo previews when the screen closes.
  useEffect(() => { const held = urls.current; return () => { for (const url of held) URL.revokeObjectURL(url); }; }, []);

  // Show the "tap a damaged area" hint once, until the customer has tapped a part.
  useEffect(() => {
    let learned = false;
    try { learned = localStorage.getItem(LESSON_KEY) === "1"; } catch { /* storage unavailable */ }
    if (learned) return;
    const show = setTimeout(() => setLesson(true), 400);
    const hide = setTimeout(() => setLesson(false), 3900);
    return () => { clearTimeout(show); clearTimeout(hide); };
  }, []);

  const clampFocus = useCallback((point: [number, number], z: number): [number, number] => {
    const halfW = SCENE_W / 2 / z, halfH = SCENE_H / 2 / z;
    return [Math.max(halfW, Math.min(SCENE_W - halfW, point[0])), Math.max(halfH, Math.min(SCENE_H - halfH, point[1]))];
  }, []);

  function turn(next: View) {
    if (next === view) return;
    setLesson(false); setZoom(1); setFocus([SCENE_W / 2, SCENE_H / 2]); setView(next);
  }

  function choose(key: string, { toggle = false, newMark = false, move = false } = {}) {
    if (!isPart(key)) return;
    setLesson(false);
    try { localStorage.setItem(LESSON_KEY, "1"); } catch { /* storage unavailable */ }
    const panel = parentPart(key);
    let record = newMark ? undefined : (active?.panel === panel ? active : areas.find(area => area.panel === panel && area.parts.length) ?? areas.find(area => area.panel === panel));
    let next = areas;
    if (!record) {
      if (selected.length >= MAX_AREAS) { setHelp("You can include up to 12 repairs in one request."); return; }
      const number = 1 + Math.max(0, ...areas.filter(area => area.panel === panel).map(area => area.number));
      record = { id: String(++serial.current), panel, parts: [], number, damage: PDR_ONLY.has(panel) ? "dent" : wanted, photos: {} };
      next = [...areas, record];
    }
    const parts = toggle && record.parts.includes(key) ? record.parts.filter(part => part !== key) : record.parts.includes(key) ? record.parts : [...record.parts, key];
    const updated = { ...record, parts };
    setAreas(next.map(area => (area.id === updated.id ? updated : area)));
    if (activeId !== updated.id || !parts.length) setSourceOpen(false);
    setActiveId(updated.id);
    setHelp("");
    if (move && !vehicleShapes(vehicle, view).some(shape => shape.key === key)) turn(homeView(key));
  }

  function focusArea(area: Area) {
    setActiveId(area.id); setSourceOpen(false);
    const key = area.parts[0] ?? area.panel;
    if (!vehicleShapes(vehicle, view).some(shape => shape.key === key)) turn(homeView(key));
  }

  function removeArea(id: string) {
    const area = areas.find(item => item.id === id);
    for (const photo of Object.values(area?.photos ?? {})) { URL.revokeObjectURL(photo.url); urls.current.delete(photo.url); }
    const rest = areas.filter(item => item.id !== id);
    setAreas(rest);
    if (activeId === id) setActiveId(rest.find(item => item.parts.length)?.id ?? "");
  }

  function updateActive(change: (area: Area) => Area) {
    setAreas(current => current.map(area => (area.id === activeId ? change(area) : area)));
  }

  async function onFile(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = "";
    if (!file || !active) return;
    const id = active.id;
    const step = photoSteps(active.parts[0] ?? active.panel, active.damage).find(s => !active.photos[s.id]);
    if (!step) return;
    setHelp("Adding photo…");
    let ok = false;
    try { ok = await isPhoto(file); } catch { ok = false; }
    if (!ok) { setHelp("That file could not be read as a photo. Select another picture or take one with the camera."); return; }
    const url = URL.createObjectURL(file);
    urls.current.add(url);
    const photo: Photo = { name: file.name, url, file, ...(photoScan && { check: "checking" as const }) };
    setAreas(current => current.map(area => (area.id === id ? { ...area, photos: { ...area.photos, [step.id]: photo } } : area)));
    setSourceOpen(false);
    setHelp("");
    if (!photoScan) return;
    // The customer can carry on while this runs. The answer goes to this photo only, and is dropped if it was removed.
    const checking = checkPhoto(file, active.panel);
    checks.current.set(url, checking);
    const check = await checking;
    setAreas(current => current.map(area => (area.photos[step.id]?.url === url ? { ...area, photos: { ...area.photos, [step.id]: { ...area.photos[step.id], check } } } : area)));
  }

  function renameRepair(id: string, key: string) {
    if (!isPart(key)) return;
    const panel = parentPart(key);
    const previous = areas.find(area => area.id === id);
    for (const photo of Object.values(previous?.photos ?? {})) checks.current.delete(photo.url);
    setAreas(current => current.map(area => area.id !== id ? area : {
      ...area, panel, parts: [key], number: 1 + current.filter(other => other.id !== id && other.panel === panel).length,
      damage: PDR_ONLY.has(panel) ? "dent" : wanted,
      photos: Object.fromEntries(Object.entries(area.photos).map(([view, photo]) => [view, { ...photo, check: undefined }])),
    }));
    turn(homeView(panel)); setHelp("");
  }

  async function addCameraPhoto(input: HTMLInputElement, view: "wide" | "close") {
    const file = input.files?.[0]; input.value = "";
    if (!file) return;
    if (!await isPhoto(file).catch(() => false)) { setHelp("That photo could not be read. Choose another photo."); return; }
    const id = active?.id ?? String(++serial.current);
    const url = URL.createObjectURL(file); urls.current.add(url);
    const scanPanel = view === "wide" ? "auto" : active?.panel;
    const photo: Photo = { file, name: file.name, url, ...(scanPanel ? {check: "checking"} : {}) };
    setAreas(current => {
      const record = current.find(item => item.id === id);
      return record ? current.map(item => item.id === id ? {...item, photos: {...item.photos, [view]: photo}} : item)
        : [...current, {id, panel: "", parts: [], number: 1, damage: wanted, photos: {[view]: photo}}];
    });
    setActiveId(id); setHelp("");
    if (!scanPanel) return;
    const promise = checkPhoto(file, scanPanel); checks.current.set(url, promise);
    const check = await promise;
    setAreas(current => current.map(area => {
      if (area.id !== id || area.photos[view]?.url !== url) return area;
      const detected = typeof check === "object" ? check.detected_panel : null;
      // A customer's correction always wins over a late recognition result.
      const panel = area.panel || (view === "wide" && detected && isPart(detected) ? detected : "");
      const samePanel = scanPanel === panel || (scanPanel === "auto" && detected === panel);
      return {...area, panel, parts: area.parts.length ? area.parts : panel ? [panel] : [],
        number: area.panel || !panel ? area.number : 1 + current.filter(other => other.id !== id && other.panel === panel).length,
        damage: PDR_ONLY.has(panel) ? "dent" : area.damage,
        photos: {...area.photos, [view]: {...area.photos[view], check: samePanel ? check : undefined}}};
    }));
  }

  function removePhoto(stepId: string) {
    const photo = active?.photos[stepId];
    if (photo) { URL.revokeObjectURL(photo.url); urls.current.delete(photo.url); }
    updateActive(area => { const photos = { ...area.photos }; delete photos[stepId]; return { ...area, photos }; });
  }

  function onContinue() {
    const unresolved = areas.find(area => !area.panel && area.photos.wide);
    if (unresolved) { setActiveId(unresolved.id); setHelp("Choose which panel these photos show."); return; }
    if (!selected.length) { partSelect.current?.focus(); setHelp("Select a damaged part to continue."); return; }
    if (missing.length) { focusArea(missing[0]); setHelp(`Add the ${missing[0].photos.wide ? "close-up" : "whole-panel photo"} of the ${displayName(missing[0], selected).toLowerCase()} to continue.`); addPhoto.current?.focus(); return; }
    // With the car scan on, the area is checked before any price is shown.
    if (carScan !== "off") setAskingPlace(true); else void analyse();
  }

  async function analyse() {
    setScanning(true);
    setOutcome(null);
    // The scan plays for at least MIN_SCAN_MS so the customer sees what the photo step will look like.
    const minimum = demo ? new Promise(resolve => setTimeout(resolve, MIN_SCAN_MS)) : Promise.resolve();
    let result: Outcome;
    try {
      const areas = await estimateAreas();
      const response = await fetch("/api/v1/quoting/estimates", {
        method: "POST", cache: "no-store", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        // Panel names, damage type, photo counts and the sealed photo checks go to the estimate, never photos.
        body: JSON.stringify({ areas }),
        signal: AbortSignal.timeout(15000),
      });
      const envelope = await response.json();
      result = response.ok && envelope?.data ? { kind: "estimate", estimate: envelope.data as Estimate }
        : { kind: "unavailable", message: typeof envelope?.error?.message === "string" ? envelope.error.message : "An estimate isn't available right now." };
    } catch {
      result = { kind: "unavailable", message: "We couldn't reach the estimate service. A technician will price your repair." };
    }
    await minimum;
    setOutcome(result);
    setScanning(false);
    go("estimate");
  }

  function startAgain() {
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current.clear();
    setAreas([]); setActiveId(""); setOutcome(null); setHelp(""); setCar(null); setArea(null); setFindingCar(carScan !== "off");
    go("");
  }

  /** The scan is done, or the customer chose to pick the car by hand (null). Damage already marked stays. */
  function onCar(found: ChosenCar | null) {
    setCar(found);
    if (found?.style) setVehicle(found.style);
    setZoom(1); setFocus([SCENE_W / 2, SCENE_H / 2]); setFindingCar(false);
  }

  /** Demo only: fills in one scratched bumper corner so the journey can be tried without any photos. */
  function loadSample() {
    setVehicle("sedan"); setZoom(1); setFocus([SCENE_W / 2, SCENE_H / 2]); setView("front"); setLesson(false);
    const id = String(++serial.current), panel = "front-right-bumper";
    setAreas([{ id, panel, parts: [panel], number: 1, damage: "scratch", photos: { wide: { name: "Sample photo", url: SAMPLE_PHOTO } } }]);
    setActiveId(id); setSourceOpen(false); setHelp("");
  }

  /** The selected damage in the form the estimate needs, with what the AI saw in the photos. No photos. */
  async function estimateAreas() {
    const wait = new Promise<null>(resolve => setTimeout(resolve, MAX_CHECK_WAIT_MS, null));
    return Promise.all(selected.map(async area => {
      const seen = await Promise.all(Object.values(area.photos).map(photo => {
        let checking = checks.current.get(photo.url);
        if (!checking && photoFirst && photoScan && photo.file) {
          checking = checkPhoto(photo.file, area.panel);
          checks.current.set(photo.url, checking);
          void checking.then(check => setAreas(current => current.map(item => item.id !== area.id || item.panel !== area.panel ? item : {
            ...item, photos: Object.fromEntries(Object.entries(item.photos).map(([key, currentPhoto]) => [key, currentPhoto.url === photo.url ? {...currentPhoto, check} : currentPhoto])),
          })));
        }
        return Promise.race([checking, wait]);
      }));
      const sealed = seen.flatMap(check => (check && typeof check === "object" && check.damage) || []).slice(0, 3);
      return { panel: area.panel, parts: area.parts, damage: area.damage, photos: Math.min(3, photoCount(area)), ...(sealed.length ? { checks: sealed } : {}) };
    }));
  }

  async function sendToTechnicians() {
    if (sending.current) return;
    sending.current = true;
    // The demo's sample photo has no file, so it is never sent with a real request.
    const groups = selected.map(area => ({ panel: area.panel, views: PHOTO_VIEWS.filter(view => area.photos[view]?.file) }));
    const chosen = groups.flatMap((group, index) => group.views.map(view => selected[index].photos[view]));
    if (groups.some(group => !group.views.includes("wide") || !group.views.includes("close"))) {
      sending.current = false; setHelp("Take both photos of each panel to request a real quote."); go(""); return;
    }
    // A photo with the customer's own ring drawn on it is a different picture, so the AI's rings no longer belong to it.
    const seals = chosen.flatMap(photo => (!photo.spot && typeof photo.check === "object" && photo.check.seal) || []);
    const lines = selected.map(area => `${displayName(area, selected)} (${area.damage === "unsure" ? "damage type not sure" : area.damage})`);
    const estimate = outcome?.kind === "estimate" ? outcome.estimate : null;
    const range = estimate && estimate.low_cents !== null && estimate.high_cents !== null ? formatRange(estimate.low_cents, estimate.high_cents) : null;
    const description = `Damage selected on the quote screen: ${lines.join("; ")}.${range ? ` Preliminary estimate ${range}, all fees and GST included.` : ""}`;
    try { sessionStorage.setItem(QUOTE_HANDOFF_KEY, JSON.stringify({ description: description.slice(0, 2000), areas: await estimateAreas(), photos: chosen.length, photo_groups: groups, checks: seals, ...(car?.label ? { vehicle: carText(car) } : {}), ...(area ?? {}) })); } catch { sending.current = false; setHelp("Your browser could not carry the repair details. Try again."); go(""); return; }
    holdPhotos(await Promise.all(chosen.flatMap(photo => photo.file ? withRing(photo.file, photo.spot) : [])), groups);
    router.push("/care/request?service=repair&from=quote");
  }

  // Pointer handling: tap toggles a part, a horizontal swipe rotates, a drag pans when zoomed.
  function onPointerDown(event: ReactPointerEvent<SVGSVGElement>) { press.current = [event.clientX, event.clientY, focus[0], focus[1]]; }
  function onPointerMove(event: ReactPointerEvent<SVGSVGElement>) {
    if (!press.current || zoom === 1 || !scene.current) return;
    const box = scene.current.getBoundingClientRect(), [x0, y0, fx, fy] = press.current;
    setFocus(clampFocus([fx - (event.clientX - x0) * SCENE_W / (box.width * zoom), fy - (event.clientY - y0) * SCENE_H / (box.height * zoom)], zoom));
  }
  function onPointerUp(event: ReactPointerEvent<SVGSVGElement>) {
    if (!press.current) return;
    const dx = event.clientX - press.current[0], dy = event.clientY - press.current[1];
    press.current = null;
    if (zoom === 1 && Math.abs(dx) > 38 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      setSwiped(true);
      turn(VIEWS[(VIEWS.indexOf(view) + (dx < 0 ? 1 : 3)) % 4]);
      return;
    }
    const key = (event.target as Element).getAttribute?.("data-key");
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && key) choose(key, { toggle: true });
  }

  const place = shapePlacement(vehicle, view);

  function toggleZoom() {
    setLesson(false);
    if (zoom > 1) { setZoom(1); setFocus([SCENE_W / 2, SCENE_H / 2]); return; }
    let point: [number, number] = [SCENE_W / 2, SCENE_H / 2];
    const shape = scene.current?.querySelector<SVGPathElement>(`[data-key="${active?.parts[0] ?? ""}"]`);
    if (shape) {
      const box = shape.getBBox(), x = (box.x + box.width / 2 + place.x) * place.scale;
      point = [view === "left" ? SCENE_W - x : x, (box.y + box.height / 2 + place.y) * place.scale];
    }
    setZoom(2); setFocus(clampFocus(point, 2));
  }

  const visibleShapes = vehicleShapes(vehicle, view).filter(shape => !(PDR_ONLY.has(shape.key) && !picked.has(shape.key) && active?.panel !== shape.key));
  const related = active ? FAMILIES.get(active.panel) ?? groupMembers(shapesFor(homeView(active.panel)).find(shape => shape.key === active.panel)?.group ?? "") : undefined;
  const steps = active?.parts.length ? photoSteps(active.parts[0], active.damage) : [];
  const nextStep = steps.find(step => !active?.photos[step.id]);
  const hasPhoto = active ? photoCount(active) > 0 : false;
  const status = !selected.length ? "Select a damaged part to continue."
    : missing.length ? `Add a photo of the ${displayName(missing[0], selected).toLowerCase()} to continue.`
    : selected.length === 1 ? "Both damage photos are ready." : "Both photos are ready for every repair.";
  const featured = selected.flatMap(area => Object.values(area.photos))[0];
  const ringed = selected.flatMap(area => Object.values(area.photos)).filter(photo => typeof photo.check === "object" && photo.check.status === "found");
  const totalPhotos = selected.reduce((n, area) => n + photoCount(area), 0);

  return <div className="quote-screen">
    <article>
      <header><SkycarLogo/><span>Damage quote</span></header>

      {stage === "car" && <CarScan practice={carScan === "practice"} onDone={onCar}/>}

      {stage === "place" && <QuoteArea place={area} contact={supportContact} onBack={() => setAskingPlace(false)} onDone={found => { setArea(found); setAskingPlace(false); void analyse(); }}/>}

      {stage === "capture" && <section aria-labelledby="quote-title">
        <div className="cam-title"><h1 id="quote-title">{photoFirst ? "Your repair photos" : "Where’s the damage?"}</h1>{!photoFirst && <p>Take a whole-panel photo and a close-up of each repair.</p>}</div>
        {carScan !== "off" && <div className="car-known"><span>{car?.label ?? carText(car) ?? "Choose your style of car"}</span><button type="button" className="car-link" onClick={() => setFindingCar(true)}>{car ? "Change car" : "Scan my car"}</button></div>}
        {photoFirst ? <main className="photo-first">
          <h2>{!active?.photos.wide ? "Photograph the whole panel" : !active.photos.close ? "Now take the close-up" : active.panel ? displayName(active, selected) : "Which panel is this?"}</h2>
          <p>{!active?.photos.wide ? "Step back until all four edges fit in the frame." : !active.photos.close ? "Keep the full scratch or dent in the frame." : "Both photos stay together with this repair."}</p>
          {active?.panel && <svg className="recognised-car" viewBox="0 0 1000 562.5" role="img" aria-label={partLabel(active.panel) + " highlighted on your car"}>
            <g transform={homeView(active.panel) === "left" ? "translate(1000 0) scale(-1 1)" : undefined}>
              <CarPicture vehicle={vehicle} view={homeView(active.panel)} colour={car?.colour ?? null} id="recognised-car-colour"/>
              {vehicleShapes(vehicle,homeView(active.panel)).filter(s => s.key === active.panel).map(shape => {
                const position = shapePlacement(vehicle,homeView(active.panel));
                return <path key={shape.key} d={shape.path} transform={`scale(${position.scale}) translate(${position.x} ${position.y})`} fill="#228fff" fillOpacity=".45" stroke="#8ed0ff" strokeWidth="4"/>;
              })}
            </g>
          </svg>}
          {active && <div className="repair-pair">{PHOTO_VIEWS.filter(view => active.photos[view]).map(view => <figure key={view}>
            {/* eslint-disable-next-line @next/next/no-img-element -- customer preview */}
            <img src={active.photos[view].url} alt={viewLabel[view]}/><figcaption>{viewLabel[view]}</figcaption><button className="car-link" type="button" onClick={() => removePhoto(view)}>Retake {viewLabel[view].toLowerCase()}</button></figure>)}</div>}
          {(!active?.photos.wide || !active.photos.close) && <>
            <div className="cam-actions">{[true,false].map(camera => <label key={String(camera)} className={camera ? "cam-file" : "cam-file cam-library"}>{camera ? "Take photo" : "Use existing photo"}
              <input type="file" accept="image/*" capture={camera ? "environment" : undefined} onChange={event => void addCameraPhoto(event.currentTarget, active?.photos.wide ? "close" : "wide")}/></label>)}</div>
            {!active?.photos.wide && <p className="scan-notice">Anthropic’s AI checks the panel and damage. Keep people and number plates out of the frame. <Link href="/privacy">Privacy</Link></p>}
          </>}
          {active?.photos.wide && <>
            {active.photos.wide.check === "checking" && !active.panel && <p role="status">Identifying the panel…</p>}
            <label className="cam-select">{active.panel ? "Panel · change if needed" : "Choose the panel if needed"}
              <select value={active.panel} onChange={event => renameRepair(active.id, event.target.value)}>
                <option value="" disabled>Which panel?</option>{[...new Set([...PART_OPTIONS.map(p => parentPart(p.key)), ...PDR_ONLY])].map(key => <option key={key} value={key}>{vehicleWording(vehicle, partLabel(key))}</option>)}
              </select></label>
            {active.panel && active.photos.close && areas.length < MAX_AREAS && <button className="secondary" type="button" onClick={() => {setActiveId(""); setHelp("");}}>Add another panel</button>}
            <button className="car-link" type="button" onClick={() => removeArea(active.id)}>Remove this repair</button>
          </>}
          {areas.length > 1 && <div className="damage-list">{areas.map((item,index) => <button key={item.id} type="button" onClick={() => setActiveId(item.id)}>{item.panel ? displayName(item, selected) : "Repair " + (index+1)}</button>)}</div>}
          {selected.length > 0 && !missing.length && !areas.some(item => !item.panel) && <button className="primary" type="button" onClick={onContinue}>See my estimate</button>}
          {!areas.length && <button type="button" className="car-link" onClick={() => setPhotoFirst(false)}>Choose on the car instead</button>}
          <p role="status">{help}</p>
        </main> : <>{!car?.style && <div className="vehicle-types" role="group" aria-label="Vehicle type">{VEHICLES.map(key => <button key={key} type="button" aria-pressed={vehicle === key} onClick={() => { setVehicle(key); setZoom(1); setFocus([SCENE_W / 2, SCENE_H / 2]); }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- small decorative picture, already sized */}
          <img src={vehiclePicture(key, "right")} alt="" width={160} height={90}/>{VEHICLE_NAMES[key]}</button>)}</div>}
        <div className="ev-view">
          <svg ref={scene} className="ev-scene" viewBox={`0 0 ${SCENE_W} ${SCENE_H}`} role="img" key={`${vehicle}-${view}`}
            aria-label={`${VEHICLE_NAMES[vehicle]}, ${VIEW_NAMES[view].toLowerCase()}. Select a part by tapping it or using the list.`}
            style={{ touchAction: zoom > 1 ? "none" : "pan-y" }}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => { press.current = null; }}>
            <defs>{visibleShapes.filter(shape => picked.has(shape.key) && FAMILIES.has(shape.key)).map(shape => <mask id={`quote-mask-${shape.key}`} key={shape.key}>
              <rect width="1800" height="1000" fill="white"/>
              {visibleShapes.filter(other => other.key !== shape.key && parentPart(other.key) === shape.key).map(other => <path key={other.key} d={other.path} fill="black"/>)}
            </mask>)}</defs>
            <g transform={`translate(${SCENE_W / 2} ${SCENE_H / 2}) scale(${zoom}) translate(${-focus[0]} ${-focus[1]})`}>
              <g transform={view === "left" ? `translate(${SCENE_W} 0) scale(-1 1)` : undefined}>
                <CarPicture vehicle={vehicle} view={view} colour={car?.colour ?? null} id="quote-car-colour"/>
                <g transform={`scale(${place.scale}) translate(${place.x} ${place.y})`}>
                  {visibleShapes.map(shape => <path key={shape.key} d={shape.path} className="ev-hit" data-key={shape.key} data-picked={picked.has(shape.key)}
                    data-teaching={lesson && shape.key === "right-front-door" ? "yes" : undefined}
                    mask={picked.has(shape.key) && FAMILIES.has(shape.key) ? `url(#quote-mask-${shape.key})` : undefined}><title>{vehicleWording(vehicle, partLabel(shape.key))}</title></path>)}
                </g>
              </g>
            </g>
          </svg>
          {lesson && view === "right" && zoom === 1 && <div className="tap-lesson" aria-hidden="true"><span className="tap-ripple"/><span className="tap-finger">👆</span><span className="tap-caption">Tap a damaged area</span></div>}
          <button type="button" className="ev-zoom" onClick={toggleZoom}>{zoom > 1 ? "Zoom out" : "Zoom in"}</button>
        </div>
        <div className="ev-rotate-cue"><button type="button" onClick={() => turn(VIEWS[(VIEWS.indexOf(view) + 1) % 4])} aria-label="Rotate to the next vehicle view"><span aria-hidden="true">⟳</span><b>360°</b>{!swiped && <span>Swipe to rotate</span>}</button></div>
        <nav aria-label="Vehicle view">{VIEWS.map(v => <button key={v} type="button" aria-pressed={v === view} onClick={() => turn(v)}>{VIEW_NAMES[v]}</button>)}</nav>
        <main>
          {demo && !selected.length && <button type="button" className="secondary sample-start" onClick={loadSample}>No photo handy? Try a sample</button>}
          <p className="ev-sidehelp">Tap each part that needs repair. Tap it again to deselect. Left and right are from the driver’s seat.</p>
          <label className="cam-select">Panel or area<select ref={partSelect} value={active?.panel ?? ""} onChange={event => event.target.value && choose(event.target.value, { move: true })}>
            <option value="">Select a part</option>
            {PART_OPTIONS.map(option => <option key={option.key} value={option.key}>{vehicleWording(vehicle, option.label)}</option>)}
            <optgroup label="Paintless dent repair only">{[...PDR_ONLY].map(key => <option key={key} value={key}>{partLabel(key)} · PDR only</option>)}</optgroup>
          </select></label>
          {active && related && <div className="related">{related.map(key => <button key={key} type="button" aria-pressed={active.parts.includes(key)} onClick={() => choose(key, { toggle: true })}>{vehicleWording(vehicle, shortName(key))}</button>)}</div>}

          <div className="photo-area">
            {(!active?.parts.length || nextStep) && <button ref={addPhoto} type="button" className="photo-box" aria-expanded={sourceOpen} aria-controls="quote-photo-sources"
              onClick={() => { if (!active?.parts.length) { partSelect.current?.focus(); return; } setSourceOpen(open => !open); }}>
              <span className="photo-plus" aria-hidden="true">+</span>
              <strong>{hasPhoto ? "Add another photo" : "Add a photo"}</strong>
              <span className="photo-part">{active?.parts.length ? `${displayName(active, selected)}${nextStep?.id === "angle" ? " · Optional" : ""}` : "Select the damaged area first"}</span>
            </button>}
            {sourceOpen && nextStep && active && <div id="quote-photo-sources" className="cam-guide">
              <small>{displayName(active, selected)} · {nextStep.id === "angle" ? "Optional extra photo" : nextStep.id === "wide" ? "Photo 1 of 2" : "Photo 2 of 2"}</small>
              <h2>{nextStep.name}</h2><p>{nextStep.tip}</p>
              {photoScan && <p className="scan-notice">Your photo is sent to Anthropic’s AI to find the damage. Leave number plates and people out if you can. <Link href="/privacy" target="_blank">Privacy</Link></p>}
              <div className="cam-actions">
                <label className="cam-file">Take photo<input type="file" accept="image/*" capture="environment" onChange={event => onFile(event.currentTarget)}/></label>
                <label className="cam-file cam-library">Use existing photo<input type="file" accept="image/*" onChange={event => onFile(event.currentTarget)}/></label>
              </div>
            </div>}
          </div>

          {active?.parts.length ? <div className="guide">
            <label className="cam-select">Damage type<select value={active.damage} disabled={PDR_ONLY.has(active.panel)} onChange={event => updateActive(area => ({ ...area, damage: event.target.value as Damage }))}>
              <option value="unsure">Not sure</option><option value="scratch">Scratch or scuff</option><option value="dent">{PDR_ONLY.has(active.panel) ? "Dent · paintless repair only" : "Dent"}</option>
            </select></label>
            {Object.entries(active.photos).map(([stepId, photo]) => {
              const step = photoSteps(active.parts[0], "unsure").find(s => s.id === stepId);
              return <div key={stepId}><div className="cam-record">
                {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the customer's own photo */}
                <img src={photo.url} alt={`Your photo: ${step?.name ?? "damage"}`}/>
                <span>✓ {step?.name}</span>
                <button type="button" onClick={() => removePhoto(stepId)} aria-label={`Remove photo: ${step?.name}`}>Remove</button>
              </div>{photo.check && <PhotoCheck url={photo.url} check={photo.check}/>}</div>;
            })}
            {hasPhoto && <button type="button" className="add-mark" onClick={() => choose(active.parts[0], { newMark: true })}>Add a separate mark on this part</button>}
            {Object.entries(active.photos).map(([stepId, photo]) => <DamageSpot key={stepId} url={photo.url} spot={photo.spot}
              onChange={spot => updateActive(area => ({ ...area, photos: { ...area.photos, [stepId]: { ...area.photos[stepId], spot } } }))}/>)}
          </div> : null}
          <p className="cam-help" aria-live="polite">{help}</p>

          {selected.length > 0 && <section className="damage-list" aria-labelledby="quote-selected"><h2 id="quote-selected">Selected damage</h2>
            {selected.map(area => {
              const n = photoCount(area), label = displayName(area, selected), state = n ? `✓ ${n} ${n === 1 ? "photo" : "photos"}` : "Add photo";
              return <div className="damage-row" key={area.id}>
                <button type="button" onClick={() => focusArea(area)} aria-label={`${label}, ${state}`}><span>{label}</span><small>{state}</small></button>
                <button type="button" onClick={() => removeArea(area.id)} aria-label={`Remove ${label} from request`}>Remove</button>
              </div>;
            })}
          </section>}

          <div className="capture-next"><p id="quote-status" aria-live="polite">{status}</p><button type="button" className="primary" onClick={onContinue} aria-describedby="quote-status">Continue</button></div>
          <p className="cam-help">{photoScan ? "The estimate uses the parts you select and the damage the AI can see in your photos." : "Your photos stay on this device for the estimate. Only the parts you select and the damage type are sent."}</p>
        </main></>}
      </section>}

      {stage === "scanning" && <section className="analysis-stage" aria-label="Preparing your estimate">
        <div className="analysis-heading"><h1>Preparing your estimate.</h1><p role="status">{photoScan ? "Using the parts you selected and the damage in your photos." : "Using the panels and damage types you selected."}</p></div>
        <figure className="scan-figure">
          {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the customer's own photo */}
          <div className="scan-view">{featured && <img src={featured.url} alt={`Repair photo for ${displayName(selected[0], selected)}`}/>}<span className="scan-corners" aria-hidden="true"/><span className="scan-light" aria-hidden="true"/></div>
          <figcaption><span>{selected[0] ? vehicleWording(vehicle, partLabel(selected[0].panel)) : ""}</span><span>{totalPhotos === 1 ? "1 photo" : `${totalPhotos} photos`}</span></figcaption>
        </figure>
        <div className="scan-footer"><span className="scan-mark" aria-hidden="true"/><span>{photoScan ? "If the AI can’t see the damage clearly, the price comes from the parts you selected." : "Example of the AI photo scan. The price doesn’t use your photos yet."}</span></div>
      </section>}

      {stage === "estimate" && <section className="assessment" aria-labelledby="estimate-title">
        <div className="cam-title"><p className="preliminary-badge">Preliminary estimate</p><h1 id="estimate-title" tabIndex={-1}>Your repair estimate</h1><p>For the damage you selected.</p></div>
        <div className="estimate-content">
          {outcome?.kind === "estimate" ? <EstimateLines estimate={outcome.estimate} vehicle={vehicle} areas={selected}/> : <p className="estimate-unavailable" role="status">{outcome?.message}</p>}
          {ringed.length > 0 && <section className="ringed-photos" aria-labelledby="ringed-title"><h2 id="ringed-title">Damage we found in your photos</h2>
            {ringed.map(photo => <PhotoCheck key={photo.url} url={photo.url} check={photo.check!}/>)}</section>}
          <p className="estimate-note">This is a preliminary estimate, not a confirmed price. Nearby technicians will confirm it or send their own price with a reason, and you choose who does the job.</p>
          <AftercareNote warranty={warranty}/>
          <div className="decision-buttons">{demo && <button type="button" className="primary" onClick={() => go("offers")}>See sample technician offers</button>}<button type="button" className={demo ? "secondary" : "primary"} onClick={sendToTechnicians}>Send to technicians</button><button type="button" className="secondary" onClick={() => go("")}>Edit panels and photos</button></div>
          <div className="estimate-foot"><Link href="/">Back to Skycar</Link></div>
        </div>
      </section>}

      {stage === "demo" && <DemoJourney job={demoJob} step={step} go={go} onRestart={startAgain}/>}
    </article>
  </div>;
}

function EstimateLines({ estimate, vehicle, areas }: { estimate: Estimate; vehicle: Vehicle; areas: Area[] }) {
  const total = estimate.low_cents !== null && estimate.high_cents !== null ? formatRange(estimate.low_cents, estimate.high_cents) : null;
  return <>
    <div className="estimate-lines">{[...new Set(areas.map(area => area.panel))].map(panel => <section className="repair-card" key={panel}>
      <h2>{vehicleWording(vehicle,partLabel(panel))}</h2>
      {areas.filter(area => area.panel === panel).map(area => <div className="repair-pair" key={area.id}>{PHOTO_VIEWS.filter(view => area.photos[view]).map(view => <figure key={view}>
        {/* eslint-disable-next-line @next/next/no-img-element -- customer's local photos */}
        <img src={area.photos[view].url} alt={viewLabel[view] + " of " + partLabel(panel)}/><figcaption>{viewLabel[view]}</figcaption>
      </figure>)}</div>)}
      {estimate.lines.filter(line => line.panel === panel).map((line, index) => <div className="estimate-row" key={`${line.panel}-${index}`}>
      <span>{line.note && <small>{line.note}</small>}<strong>{vehicleWording(vehicle, line.label)}</strong></span>
      <span>{line.low_cents !== null && line.high_cents !== null ? formatRange(line.low_cents, line.high_cents) : "Technician to price"}</span>
    </div>)}</section>)}{estimate.lines.filter(line => !areas.some(area => area.panel === line.panel)).map((line,i) => <div key={i} className="estimate-row"><strong>{line.label}</strong>{line.low_cents !== null && line.high_cents !== null ? formatRange(line.low_cents,line.high_cents) : "Technician to price"}</div>)}</div>
    <div className="estimate-sum"><span>{estimate.status === "needs_review" && total ? "Estimate for the priced parts" : "Estimated total"}</span><strong aria-live="polite">{total ?? "Technician to price"}</strong></div>
    {total && estimate.basis === "customer_total" && <p className="estimate-fees">All fees and GST included</p>}
    {estimate.source === "preview" && <p className="estimate-source">Test preview: the AI quoting service isn’t connected yet, so this range comes from typical Skycar quotes.</p>}
  </>;
}
