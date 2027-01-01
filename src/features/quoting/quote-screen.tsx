"use client";

// Customer damage quote screen (#205): rotate the car, tap damaged panels, add photos of them, watch the
// photo scan, then see a preliminary estimate from the separate AI quoting service.
// Design: docs/ai-quoting/skycar-repair-analysis.html (PR #201).

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  FAMILIES, PART_OPTIONS, PDR_ONLY, UNSURE_PANEL, VIEWS, VIEW_NAMES, areaName, groupMembers, homeView, isPart,
  parentPart, partLabel, photoDisagrees, photoSteps, shapesFor, shortName, type View,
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
import { panelUnclear, photoRequest } from "@/domain/quoting/photo-scan";
import { PanelPhotos } from "./panel-photos";
import { useCarPicture } from "./use-car-picture";
import { holdPhotos } from "./photo-handoff";
import { PHOTO_VIEWS, photoLabel, type PhotoView } from "@/domain/quoting/repair-photos";
import { MAX_AREAS } from "@/domain/quoting/estimate";
import "./quote-screen.css";
import "./demo-journey.css";
import { SkycarLogo } from "@/components/skycar-logo";

type Photo = { name: string; url: string; file?: File; check?: PhotoCheckState; spot?: Spot; /** The same picture, already used for another panel. */ twin?: string };
type Area = { id: string; panel: string; parts: string[]; number: number; damage: Damage; photos: Record<string, Photo>; /** The customer said the panel is right although the photo looked like another. */ sure?: boolean; /** The customer carried on with the photo they had. */ enough?: boolean; /** The customer said a picture used for two panels shows damage on both. */ both?: boolean };
type Outcome = { kind: "estimate"; estimate: Estimate } | { kind: "technician" } | { kind: "unavailable"; message: string };

const SAMPLE_PHOTO = "/images/quote-sample-scratch.webp";
const SCENE_W = 1000, SCENE_H = 562.5;
const MIN_SCAN_MS = 2600;
/** A photo check usually takes 3 to 7 seconds. After this the estimate goes ahead without it. */
const MAX_CHECK_WAIT_MS = 20_000;

/** The panel the whole-panel photo seems to show, when that isn't the one the customer chose and they haven't answered yet. */
const otherPanel = (area: Area, check = area.photos.wide?.check) =>
  !area.sure && typeof check === "object" && check.detected_panel && (area.panel === UNSURE_PANEL || photoDisagrees(area.panel, check.detected_panel)) ? check.detected_panel : null;

async function sameFile(a: File, b: File) {
  if (a.size !== b.size) return false;
  const [one, two] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]).then(files => files.map(file => new Uint8Array(file)));
  return one.every((byte, index) => byte === two[index]);
}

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

/** Every photo is shown to the customer before it can be sent, so one this phone can't show isn't added. */
async function canShow(file: File) {
  if (!await isPhoto(file)) return false;
  (await createImageBitmap(file)).close();
  return true;
}
const NOT_SHOWN = "This photo can’t be shown, so it wasn’t added. Try again or choose another one.";

function areaTitle(vehicle: Vehicle, area: Area, all: Area[]) {
  const base = vehicleWording(vehicle, areaName(area.panel, area.parts));
  return all.some(other => other.panel === area.panel && other.id !== area.id && other.parts.length) ? `${base} · mark ${area.number}` : base;
}

export function QuoteScreen({ demo = false, photoScan = false, carScan = "off", wanted = "unsure", carId, supportContact = null, warranty = false }: { carId?: string; demo?: boolean; photoScan?: boolean; carScan?: "off" | "practice" | "on"; wanted?: Damage; supportContact?: SupportContact | null; warranty?: boolean }) {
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
  const [areas, setAreas] = useState<Area[]>([]);
  const [activeId, setActiveId] = useState("");
  const [sourceOpen, setSourceOpen] = useState(false);
  const [help, setHelp] = useState("");
  /** A photo is still being read, so it isn't on the screen yet. */
  const [adding, setAdding] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // The address holds the step, so the phone's Back button moves one step back. Without a result to
  // show (for example after going back and changing the damage) the customer sees the first screen.
  // With the photo scan on, the customer first taps the panel (""), then takes its photos ("photos"). "change" is the car
  // again, to move those photos to another panel, and "area" asks for the suburb.
  const hasPanel = areas.some(area => area.parts.length);
  const capturing = !step || (photoScan && ["photos", "change", "area"].includes(step));
  const placeOpen = photoScan ? step === "area" && hasPanel : askingPlace;
  const stage = scanning ? "scanning" : !outcome || capturing ? (findingCar ? "car" : placeOpen ? "place" : "capture") : demo && isDemoStep(step) ? "demo" : "estimate";
  const takingPhotos = photoScan && hasPanel && (step === "photos" || step === "area");
  const moving = photoScan && hasPanel && step === "change";
  const [swiped, setSwiped] = useState(false);
  const serial = useRef(0);
  const sending = useRef(false);
  const press = useRef<[number, number, number, number] | null>(null);
  const scene = useRef<SVGSVGElement>(null);
  const addPhoto = useRef<HTMLButtonElement>(null);
  const partSelect = useRef<HTMLSelectElement>(null);
  const question = useRef<HTMLElement>(null);
  /** The estimate went back to ask about a panel, so the suburb isn't asked a second time. */
  const resume = useRef(false);
  const urls = useRef(new Set<string>());
  /** Each photo's check by its preview address, so the estimate can wait for the ones still running. */
  const checks = useRef(new Map<string, Promise<PhotoCheckState>>());

  const selected = useMemo(() => areas.filter(area => area.parts.length), [areas]);
  const active = areas.find(area => area.id === activeId);
  const picked = useMemo(() => new Set(selected.flatMap(area => area.parts)), [selected]);
  const missing = selected.filter(area => !photoCount(area));
  /** One panel in doubt and a technician prices the whole job: a price for only the other panels would be too low. */
  const unsurePanel = selected.some(area => area.panel === UNSURE_PANEL);
  const wideTip = (area: Area) => area.panel === UNSURE_PANEL ? "Step back until you can see the whole panel and the parts of the car around it." : photoSteps(area.panel, "scratch")[0].tip;
  /** Which other photo would help, when the one there is isn't enough. */
  const wantedPhoto = (area: Area) => !photoScan || area.enough ? null : photoRequest(area.photos, area.panel === UNSURE_PANEL ? "damaged panel" : vehicleWording(vehicle, partLabel(area.panel)).toLowerCase(), wideTip(area));
  /** The other repair that already uses this picture. The same scratch would be charged on both, so the customer is asked. */
  const sharedWith = (area: Area) => area.both ? undefined : selected.find(other => other.id !== area.id && Object.values(area.photos).some(photo => photo.twin && Object.values(other.photos).some(item => item.url === photo.twin)));
  const open = (area: Area) => !photoCount(area) || Boolean(sharedWith(area) || otherPanel(area) || wantedPhoto(area));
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
  useEffect(() => { window.scrollTo({ top: 0 }); }, [stage, takingPhotos]);

  // Release photo previews when the screen closes.
  // On a slow connection the list can be used before the page is ready to listen: that first choice still counts.
  useEffect(() => { if (partSelect.current?.value) partSelect.current.dispatchEvent(new Event("change", { bubbles: true })); }, []);
  useEffect(() => { const held = urls.current; return () => { for (const url of held) URL.revokeObjectURL(url); }; }, []);

  const clampFocus = useCallback((point: [number, number], z: number): [number, number] => {
    const halfW = SCENE_W / 2 / z, halfH = SCENE_H / 2 / z;
    return [Math.max(halfW, Math.min(SCENE_W - halfW, point[0])), Math.max(halfH, Math.min(SCENE_H - halfH, point[1]))];
  }, []);

  function turn(next: View) {
    if (next === view) return;
    setZoom(1); setFocus([SCENE_W / 2, SCENE_H / 2]); setView(next);
  }

  function choose(key: string, { toggle = false, newMark = false, move = false } = {}) {
    if (!isPart(key)) return;
    if (moving && active) { if (parentPart(key) !== active.panel) movePanel(active.id, key); go("photos"); return; }
    const panel = parentPart(key);
    // The customer now knows the panel after all: "not sure" goes, unless it already has photos.
    const known = areas.filter(area => area.panel !== UNSURE_PANEL || photoCount(area));
    let record = newMark ? undefined : (active?.panel === panel ? active : known.find(area => area.panel === panel && area.parts.length) ?? known.find(area => area.panel === panel));
    let next = known;
    if (!record) {
      if (selected.length >= MAX_AREAS) { setHelp("You can include up to 12 repairs in one request."); return; }
      const number = 1 + Math.max(0, ...areas.filter(area => area.panel === panel).map(area => area.number));
      record = { id: String(++serial.current), panel, parts: [], number, damage: PDR_ONLY.has(panel) ? "dent" : wanted, photos: {} };
      next = [...known, record];
    }
    const parts = toggle && record.parts.includes(key) ? record.parts.filter(part => part !== key) : record.parts.includes(key) ? record.parts : [...record.parts, key];
    const updated = { ...record, parts };
    setAreas(next.map(area => (area.id === updated.id ? updated : area)));
    if (activeId !== updated.id || !parts.length) setSourceOpen(false);
    setActiveId(updated.id);
    setHelp("");
    if (move && !vehicleShapes(vehicle, view).some(shape => shape.key === key)) turn(homeView(key));
  }

  const nextMark = (all: Area[], panel: string) => 1 + Math.max(0, ...all.filter(area => area.panel === panel).map(area => area.number));

  /** The customer can't find the panel on the car. Their photos still go to a technician. */
  function chooseUnsure() {
    if (moving && active) { markUnsure(active); go("photos"); return; }
    const waiting = selected.find(area => area.panel === UNSURE_PANEL && !photoCount(area));
    if (!waiting && selected.length >= MAX_AREAS) { setHelp("You can include up to 12 repairs in one request."); return; }
    const record: Area = waiting ?? { id: String(++serial.current), panel: UNSURE_PANEL, parts: [UNSURE_PANEL], number: nextMark(areas, UNSURE_PANEL), damage: wanted, photos: {} };
    if (!waiting) setAreas([...areas, record]);
    setActiveId(record.id); setHelp(""); go("photos");
  }

  /** The photos stay together as one repair. The AI has looked at them already and isn't asked again. */
  function markUnsure(area: Area) {
    setAreas(current => current.map(item => item.id !== area.id ? item : { ...item, sure: true, ...(item.panel !== UNSURE_PANEL &&
      { panel: UNSURE_PANEL, parts: [UNSURE_PANEL], damage: wanted, number: nextMark(current, UNSURE_PANEL) }) }));
    setHelp("");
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
    setAdding(true);
    try { ok = await canShow(file); } catch { ok = false; }
    setAdding(false);
    if (!ok) { setHelp(NOT_SHOWN); return; }
    const url = URL.createObjectURL(file);
    urls.current.add(url);
    const photo: Photo = { name: file.name, url, file };
    setAreas(current => current.map(area => (area.id === id ? { ...area, photos: { ...area.photos, [step.id]: photo } } : area)));
    setSourceOpen(false);
    setHelp("");
  }

  /** Checks one photo for damage. An answer that comes too late, for a photo or panel that has since changed, is dropped. */
  function startCheck(photo: { file?: File; url: string }, panel: string, identify = false) {
    if (!photo.file) return;
    const checking = checkPhoto(photo.file, panel, identify);
    checks.current.set(photo.url, checking);
    const show = (check: PhotoCheckState) => setAreas(current => current.map(area => Object.values(area.photos).some(item => item.url === photo.url)
      ? { ...area, photos: Object.fromEntries(Object.entries(area.photos).map(([view, item]) => [view, item.url === photo.url ? { ...item, check } : item])) } : area));
    show("checking");
    void checking.then(check => { if (checks.current.get(photo.url) === checking) show(check); });
  }

  /** The photos stay with the repair, and are checked again as the panel the customer now says it is. */
  function movePanel(id: string, key: string, keepWideCheck = false) {
    const panel = parentPart(key), previous = areas.find(area => area.id === id);
    if (!previous) return;
    // A panel is one repair, however many photos show it: two entries for it would be charged twice.
    const same = selected.find(area => area.id !== id && area.panel === panel);
    if (same) {
      const all = addPhotos(same.photos, Object.entries(previous.photos));
      setAreas(current => current.filter(area => area.id !== id).map(area => area.id === same.id ? { ...area, photos: all.photos, enough: false } : area));
      setActiveId(same.id);
      for (const photo of all.added) startCheck(photo, panel);
      turn(homeView(panel)); setHelp(all.full ? "Three photos per panel is the most, so we kept the first three." : "");
      return;
    }
    setAreas(current => current.map(area => area.id !== id ? area : {
      ...area, panel, parts: [key], sure: true, enough: false, number: 1 + Math.max(0, ...current.filter(other => other.id !== id && other.panel === panel).map(other => other.number)),
      damage: PDR_ONLY.has(panel) ? "dent" : wanted,
    }));
    for (const [view, photo] of Object.entries(previous.photos)) if (!(view === "wide" && keepWideCheck)) startCheck(photo, panel);
    turn(homeView(panel)); setHelp("");
  }

  /** Adds photos to a panel's own, each in its usual place or else the next free one. */
  function addPhotos(own: Record<string, Photo>, more: [string, Photo][]) {
    const photos = { ...own }, added: Photo[] = [];
    let full = false;
    for (const [view, photo] of more) {
      const place = photos[view] ? PHOTO_VIEWS.find(item => !photos[item]) : view;
      if (!place) { full = true; dropPhoto(photo); continue; }
      photos[place] = photo; added.push(photo);
    }
    return { photos, added, full };
  }

  /** The photo belongs to the panel the scan saw. When that panel is already chosen, only the photo moves and this repair still needs one. */
  function acceptSeenPanel(area: Area, panel: string) {
    const same = selected.find(item => item.id !== area.id && item.panel === panel), photo = area.photos.wide;
    if (!same || !photo || area.panel === UNSURE_PANEL) { movePanel(area.id, panel, true); return; }
    const all = addPhotos(same.photos, [["wide", photo]]);
    const rest = { ...area.photos }; delete rest.wide;
    setAreas(current => current.map(item => item.id === same.id ? { ...item, photos: all.photos, enough: false } : item.id === area.id ? { ...item, photos: rest } : item));
    setHelp(all.full ? `Your ${displayName(same, selected).toLowerCase()} already has three photos.` : `Moved to your ${displayName(same, selected).toLowerCase()} photos.`);
  }

  function dropPhoto(photo: Photo) { URL.revokeObjectURL(photo.url); urls.current.delete(photo.url); checks.current.delete(photo.url); }

  function keepPanel(area: Area) {
    setAreas(current => current.map(item => item.id === area.id ? { ...item, sure: true } : item));
    startCheck(area.photos.wide, area.panel);
  }

  async function addPanelPhoto(input: HTMLInputElement, view: PhotoView) {
    const file = input.files?.[0]; input.value = "";
    if (!file || !active) return;
    const { id, panel } = active;
    setHelp("Adding photo…");
    setAdding(true);
    const ok = await canShow(file).catch(() => false);
    setAdding(false);
    if (!ok) { setHelp(NOT_SHOWN); return; }
    let twin: string | undefined;
    for (const other of selected) for (const item of other.id === id ? [] : Object.values(other.photos))
      if (!twin && item.file && await sameFile(file, item.file).catch(() => false)) twin = item.url;
    const photo: Photo = { file, name: file.name, url: URL.createObjectURL(file), twin };
    urls.current.add(photo.url);
    // A close-up that was taken first makes room for the whole panel; a photo that couldn't be used is replaced.
    const before = active.photos[view], isCloseUp = before && view === "wide" && !wantedPhoto(active)?.replaces;
    if (before && !isCloseUp) dropPhoto(before);
    setAreas(current => current.map(area => area.id === id ? { ...area, enough: false, ...(view === "wide" && { sure: false }),
      photos: { ...area.photos, ...(isCloseUp && { close: area.photos.wide }), [view]: photo } } : area));
    setHelp("");
    startCheck(photo, panel, view === "wide");
  }

  function takePhotos() {
    if (!selected.length) return;
    if (!active?.parts.length || !open(active)) setActiveId((selected.find(open) ?? selected[0]).id);
    setHelp(""); go("photos");
  }

  function removePhoto(stepId: string) {
    const photo = active?.photos[stepId];
    if (photo) dropPhoto(photo);
    updateActive(area => { const photos = { ...area.photos }; delete photos[stepId]; return { ...area, photos, enough: false, both: false }; });
  }

  /** Both panels are damaged in the one picture, so it is checked as this panel too. */
  function keepBoth(area: Area) {
    setAreas(current => current.map(item => item.id === area.id ? { ...item, both: true } : item));
    if (area.panel === UNSURE_PANEL) return;
    const photo = area.photos.wide, checking = photo?.check === "checking" ? checks.current.get(photo.url) : undefined;
    // The customer has answered for this photo, so an answer still on its way mustn't ask about the panel again.
    if (checking || otherPanel(area)) setAreas(current => current.map(item => item.id === area.id ? { ...item, sure: true } : item));
    if (otherPanel(area)) startCheck(photo, area.panel);
    else void checking?.then(check => { if (checks.current.get(photo.url) === checking && otherPanel(area, check)) startCheck(photo, area.panel); });
  }

  function skipPhoto(area: Area) {
    const closeUp = wantedPhoto(area)?.view === "wide" && !wantedPhoto(area)?.replaces;
    setAreas(current => current.map(item => item.id !== area.id ? item : { ...item, enough: true, photos: closeUp && item.photos.wide ? { close: item.photos.wide } : item.photos }));
  }

  function onContinue() {
    if (!selected.length) { partSelect.current?.focus(); setHelp("Select a damaged part to continue."); return; }
    if (missing.length) { focusArea(missing[0]); setHelp(`Add a photo of the ${displayName(missing[0], selected).toLowerCase().replace(" · full width", "")} to continue.`); addPhoto.current?.focus(); return; }
    const unsure = selected.find(open);
    if (unsure) { askAbout(unsure); return; }
    if (resume.current && area) { void analyse(); return; }
    // With the car scan on, the area is checked before any price is shown.
    if (carScan === "off") void analyse(); else if (photoScan) go("area"); else setAskingPlace(true);
  }

  function askAbout(area: Area) {
    setActiveId(area.id);
    setTimeout(() => { question.current?.scrollIntoView({ block: "center" }); question.current?.focus({ preventScroll: true }); }, 60);
  }

  /** The finished check of a photo, or null when it takes too long. */
  function finishedCheck(photo: Photo | undefined, wait: Promise<null>) {
    return Promise.race([photo ? checks.current.get(photo.url) ?? null : null, wait]);
  }

  async function analyse() {
    setScanning(true);
    setOutcome(null);
    // The scan plays for at least MIN_SCAN_MS so the customer sees what the photo step will look like.
    const minimum = demo ? new Promise(resolve => setTimeout(resolve, MIN_SCAN_MS)) : Promise.resolve();
    // A slow scan can still find another panel, or need another photo, after the customer pressed on. Ask before showing a price.
    const wait = new Promise<null>(resolve => setTimeout(resolve, MAX_CHECK_WAIT_MS, null));
    const settled = await Promise.all(selected.map(async area => ({ ...area, photos: Object.fromEntries(await Promise.all(
      Object.entries(area.photos).map(async ([view, photo]) => [view, { ...photo, check: await finishedCheck(photo, wait) ?? photo.check }] as const))) })));
    const unsure = settled.find(open);
    if (unsure) { resume.current = true; setScanning(false); go("photos"); askAbout(unsure); return; }
    resume.current = false;
    if (unsurePanel) { await minimum; setOutcome({ kind: "technician" }); setScanning(false); go("estimate"); return; }
    let result: Outcome;
    try {
      const areas = await estimateAreas(wait);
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
    setVehicle("sedan"); setZoom(1); setFocus([SCENE_W / 2, SCENE_H / 2]); setView("front");
    const id = String(++serial.current), panel = "front-right-bumper";
    setAreas([{ id, panel, parts: [panel], number: 1, damage: "scratch", photos: { wide: { name: "Sample photo", url: SAMPLE_PHOTO } } }]);
    setActiveId(id); setSourceOpen(false); setHelp("");
  }

  /** The selected damage in the form the estimate needs, with what the AI saw in the photos. No photos. */
  async function estimateAreas(wait: Promise<null>) {
    return Promise.all(selected.map(async area => {
      const seen = await Promise.all(Object.values(area.photos).map(photo => finishedCheck(photo, wait)));
      const sealed = seen.flatMap(check => (check && typeof check === "object" && check.damage) || []).slice(0, 3);
      return { panel: area.panel, parts: area.parts, damage: area.damage, photos: Math.min(3, photoCount(area)), ...(sealed.length ? { checks: sealed } : {}), ...(panelUnclear(seen.map(check => check ?? undefined)) ? { unclear: true } : {}) };
    }));
  }

  async function sendToTechnicians() {
    if (sending.current) return;
    sending.current = true;
    // The demo's sample photo has no file, so it is never sent with a real request.
    const groups = selected.map(area => ({ panel: area.panel, views: PHOTO_VIEWS.filter(view => area.photos[view]?.file) }));
    const chosen = groups.flatMap((group, index) => group.views.map(view => selected[index].photos[view]));
    if (groups.some(group => !group.views.length)) {
      sending.current = false; setHelp("Add your own photo of each panel to request a real quote."); go(photoScan ? "photos" : ""); return;
    }
    // A photo with the customer's own ring drawn on it is a different picture, so the AI's rings no longer belong to it.
    const seals = chosen.flatMap(photo => (!photo.spot && typeof photo.check === "object" && photo.check.seal) || []);
    const lines = selected.map(area => `${displayName(area, selected)}${area.damage === "unsure" ? "" : ` (${area.damage})`}`);
    const estimate = outcome?.kind === "estimate" ? outcome.estimate : null;
    const range = estimate && estimate.low_cents !== null && estimate.high_cents !== null ? formatRange(estimate.low_cents, estimate.high_cents) : null;
    const description = `${unsurePanel ? "The panel is still to be confirmed from the photos, so there is no AI price. " : ""}Damage: ${lines.join("; ")}.${range ? ` AI estimate ${range}, all fees and GST included.` : ""}`;
    try { sessionStorage.setItem(QUOTE_HANDOFF_KEY, JSON.stringify({ description: description.slice(0, 2000), ...(unsurePanel ? {} : { areas: await estimateAreas(Promise.resolve(null)) }), photos: chosen.length, photo_groups: groups, checks: seals, ...(car?.label ? { vehicle: carText(car) } : {}), ...(car?.vehicleId ? { vehicle_id: car.vehicleId } : {}), ...(area ?? {}) })); } catch { sending.current = false; setHelp("Your browser could not carry the repair details. Try again."); go(""); return; }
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

  const nextOpen = selected.find(open), activeTwin = active && sharedWith(active);
  const place = shapePlacement(vehicle, view);

  function toggleZoom() {
    if (zoom > 1) { setZoom(1); setFocus([SCENE_W / 2, SCENE_H / 2]); return; }
    let point: [number, number] = [SCENE_W / 2, SCENE_H / 2];
    const shape = scene.current?.querySelector<SVGPathElement>(`[data-key="${active?.parts[0] ?? ""}"]`);
    if (shape) {
      const box = shape.getBBox(), x = (box.x + box.width / 2 + place.x) * place.scale;
      point = [view === "left" ? SCENE_W - x : x, (box.y + box.height / 2 + place.y) * place.scale];
    }
    setZoom(2); setFocus(clampFocus(point, 2));
  }

  const picture = useCarPicture(vehicle, view, car?.colour ?? null, true);
  const visibleShapes = vehicleShapes(vehicle, view).filter(shape => !(PDR_ONLY.has(shape.key) && !picked.has(shape.key) && active?.panel !== shape.key));
  // Until a panel is chosen, a finger shows what to do and one panel lights up under it.
  const showFinger = (!selected.length || moving) && picture === "ready" && zoom === 1;
  const justUnsure = selected.length === 1 && unsurePanel;
  const chosenName = selected.length === 1 ? displayName(selected[0], selected) : `${selected.length} panels`;
  const related = active ? FAMILIES.get(active.panel) ?? groupMembers(shapesFor(homeView(active.panel)).find(shape => shape.key === active.panel)?.group ?? "") : undefined;
  const steps = active?.parts.length ? photoSteps(active.parts[0], active.damage) : [];
  const nextStep = steps.find(step => !active?.photos[step.id]);
  const hasPhoto = active ? photoCount(active) > 0 : false;
  const status = !selected.length ? "Select a damaged part to continue."
    : missing.length ? `Add a photo of the ${displayName(missing[0], selected).toLowerCase().replace(" · full width", "")} to continue.`
    : selected.length === 1 ? (photoCount(selected[0]) === 1 ? "Your photo is ready." : "Your photos are ready.") : "Your photos are ready for every repair.";
  const featured = selected.flatMap(area => Object.values(area.photos))[0];
  const ringed = selected.flatMap(area => Object.values(area.photos)).filter(photo => typeof photo.check === "object" && photo.check.status === "found");
  const totalPhotos = selected.reduce((n, area) => n + photoCount(area), 0);

  const panelList = <select ref={partSelect} value={active && active.panel !== UNSURE_PANEL ? active.panel : ""} onChange={event => event.target.value && choose(event.target.value, { move: true })}>
            <option value="">Select a part</option>
            {PART_OPTIONS.map(option => <option key={option.key} value={option.key}>{vehicleWording(vehicle, option.label)}</option>)}
            <optgroup label="Paintless dent repair only">{[...PDR_ONLY].map(key => <option key={key} value={key}>{partLabel(key)}</option>)}</optgroup>
          </select>;

  return <div className="quote-screen">
    <article>
      <header><SkycarLogo/><span>Damage quote</span></header>

      {stage === "car" && <CarScan practice={carScan === "practice"} drawn carId={car ? undefined : carId} onDone={onCar}/>}

      {stage === "place" && <QuoteArea priced={!unsurePanel} place={area} contact={supportContact} onBack={() => { if (photoScan) go("photos"); else setAskingPlace(false); }} onDone={found => { setArea(found); setAskingPlace(false); void analyse(); }}/>}

      {stage === "capture" && <section aria-labelledby="quote-title">
        <div className="cam-title">{photoScan && <ol className="quote-steps" aria-label="Steps">{["Panel", "Photos", "Estimate"].map((name, index) => {
          const at = takingPhotos ? 1 : 0;
          return <li key={name} aria-current={index === at ? "step" : undefined} data-done={index < at ? "yes" : undefined}><span aria-hidden="true">{index < at ? "✓" : index + 1}</span>{name}</li>;
        })}</ol>}
        <h1 id="quote-title">{takingPhotos ? "Your damage photos" : "Where’s the damage?"}</h1>{takingPhotos ? <p>One clear photo of each panel is enough.</p> : <p>{photoScan ? "Choose the panel first, then photograph it." : "Add one clear photo of each repair."}</p>}</div>
        {carScan !== "off" && <div className="car-known"><span>{car?.label ?? carText(car) ?? "Choose your style of car"}</span><button type="button" className="car-link" onClick={() => setFindingCar(true)}>{car ? "Change car" : "Scan my car"}</button></div>}
        {takingPhotos ? <main className="panel-photos">
          {active && active.parts.length > 0 && <PanelPhotos key={active.id} vehicle={vehicle} colour={car?.colour ?? null} panel={active.panel} title={displayName(active, selected)} photos={active.photos}
            shared={activeTwin && displayName(activeTwin, selected).toLowerCase()} onBoth={() => keepBoth(active)} onOnlyOther={() => { removeArea(active.id); if (activeTwin) setActiveId(activeTwin.id); }}
            seenPanel={otherPanel(active)} request={wantedPhoto(active)} unpriced={panelUnclear(Object.values(active.photos).map(photo => photo.check))} tip={wideTip(active)} questionRef={question} help={help} onPhoto={(input, view) => void addPanelPhoto(input, view)} onRetake={removePhoto}
            onChangePanel={() => { turn(homeView(active.panel)); go("change"); }} onSkip={() => skipPhoto(active)} onKeep={() => keepPanel(active)} onUseSeen={panel => acceptSeenPanel(active, panel)} onUnsure={() => markUnsure(active)}/>}
          {selected.length > 1 && <section className="damage-list" aria-labelledby="quote-selected"><h2 id="quote-selected">Your panels</h2>
            {selected.map(area => {
              const label = displayName(area, selected), n = photoCount(area), state = !n ? "Add a photo" : sharedWith(area) || otherPanel(area) ? "Check the panel" : open(area) ? "Another photo needed" : `✓ ${n} ${n === 1 ? "photo" : "photos"}`;
              return <div className="damage-row" key={area.id}><button type="button" aria-current={area.id === activeId ? "true" : undefined} onClick={() => { setHelp(""); setActiveId(area.id); }}><span>{label}</span><small>{state}</small></button>
                <button type="button" onClick={() => removeArea(area.id)} aria-label={`Remove ${label} from request`}>Remove</button></div>;
            })}
          </section>}
          <div className="panel-buttons">
            {!nextOpen ? <button type="button" className="primary" disabled={adding} onClick={onContinue}>{unsurePanel ? "Continue" : "See my estimate"}</button>
              : active && !open(active) && <button type="button" className="primary" onClick={() => { setHelp(""); setActiveId(nextOpen.id); window.scrollTo({ top: 0 }); }}>Next: {displayName(nextOpen, selected).toLowerCase()}</button>}
            {active && !open(active) && selected.length < MAX_AREAS && <button type="button" className="secondary" onClick={() => { setHelp(""); go(""); }}>Add another panel</button>}
          </div>
        </main> : <>{!car?.style && <div className="vehicle-types" role="group" aria-label="Vehicle type">{VEHICLES.map(key => <button key={key} type="button" aria-pressed={vehicle === key} onClick={() => { setVehicle(key); setZoom(1); setFocus([SCENE_W / 2, SCENE_H / 2]); }}>
          <Image src={vehiclePicture(key, "right")} alt="" width={160} height={90} sizes="80px" loading="eager"/>{VEHICLE_NAMES[key]}</button>)}</div>}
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
                    data-teaching={showFinger && shape.key === TEACHING[view] ? "yes" : undefined}
                    mask={picked.has(shape.key) && FAMILIES.has(shape.key) ? `url(#quote-mask-${shape.key})` : undefined}><title>{vehicleWording(vehicle, partLabel(shape.key))}</title></path>)}
                </g>
              </g>
            </g>
          </svg>
          {picture !== "ready" && <p className="ev-loading" role="status">{picture === "loading" ? "Loading your car…" : "The picture is slow to load. You can choose the panel from the list below."}</p>}
          {showFinger && <div className="tap-lesson" data-view={view} data-vehicle={vehicle} aria-hidden="true"><span className="tap-ripple"/><TapFinger/></div>}
          <p className="panel-sign" role="status" data-chosen={selected.length && !moving ? "yes" : undefined} key={moving ? "moving" : [...picked].join()}>
            {moving ? "Select the correct panel" : selected.length ? justUnsure ? "A technician will find the panel" : <><span aria-hidden="true">✓</span>{chosenName} selected</> : "Select the panel"}
          </p>
          <button type="button" className="ev-zoom" onClick={toggleZoom}>{zoom > 1 ? "Zoom out" : "Zoom in"}</button>
        </div>
        <div className="ev-rotate-cue"><button type="button" onClick={() => turn(VIEWS[(VIEWS.indexOf(view) + 1) % 4])} aria-label="Rotate to the next vehicle view"><span aria-hidden="true">⟳</span><b>360°</b>{!swiped && <span>Swipe to rotate</span>}</button></div>
        <nav aria-label="Vehicle view">{VIEWS.map(v => <button key={v} type="button" aria-pressed={v === view} onClick={() => turn(v)}>{VIEW_NAMES[v]}</button>)}</nav>
        {photoScan ? <main className="panel-choice">
          <div className="panel-buttons">{moving ? <button type="button" className="secondary" onClick={() => go("photos")}>Keep {active ? displayName(active, selected).toLowerCase() : "this panel"}</button>
            : <button type="button" className="primary" disabled={!selected.length} onClick={takePhotos}>{!selected.length || nextOpen ? "Continue to photos" : "Back to my photos"}</button>}
            {!(moving && active?.panel === UNSURE_PANEL) && <button type="button" className="secondary" onClick={chooseUnsure}>I’m not sure which panel</button>}</div>
          <p className="ev-sidehelp">Turn the car to see its other sides. Tap a panel again to deselect it. Left and right are from the driver’s seat.</p>
          {!moving && active && related && <div className="related" role="group" aria-label="Parts of this panel">{related.map(key => <button key={key} type="button" aria-pressed={active.parts.includes(key)} onClick={() => choose(key, { toggle: true })}>{vehicleWording(vehicle, shortName(key))}</button>)}</div>}
          <label className="cam-select">Or use the list{panelList}</label>
          <p className="cam-help" aria-live="polite">{help}</p>
        </main> : <main>
          {demo && !selected.length && <button type="button" className="secondary sample-start" onClick={loadSample}>No photo handy? Try a sample</button>}
          <p className="ev-sidehelp">Tap each part that needs repair. Tap it again to deselect. Left and right are from the driver’s seat.</p>
          <label className="cam-select">Panel or area{panelList}</label>
          {active && related && <div className="related">{related.map(key => <button key={key} type="button" aria-pressed={active.parts.includes(key)} onClick={() => choose(key, { toggle: true })}>{vehicleWording(vehicle, shortName(key))}</button>)}</div>}

          <div className="photo-area">
            {(!active?.parts.length || nextStep) && <button ref={addPhoto} type="button" className="photo-box" aria-expanded={sourceOpen} aria-controls="quote-photo-sources"
              onClick={() => { if (!active?.parts.length) { partSelect.current?.focus(); return; } setSourceOpen(open => !open); }}>
              <span className="photo-plus" aria-hidden="true">+</span>
              <strong>{hasPhoto ? "Add another photo" : "Add a photo"}</strong>
              <span className="photo-part">{active?.parts.length ? `${displayName(active, selected)}${hasPhoto ? " · Optional" : ""}` : "Select the damaged area first"}</span>
            </button>}
            {sourceOpen && nextStep && active && <div id="quote-photo-sources" className="cam-guide">
              <small>{displayName(active, selected)} · {hasPhoto ? "Optional extra photo" : "One clear photo is enough"}</small>
              <h2>{nextStep.name}</h2><p>{nextStep.tip}</p>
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
              </div></div>;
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

          <div className="capture-next"><p id="quote-status" aria-live="polite">{status}</p><button type="button" className="primary" disabled={adding} onClick={onContinue} aria-describedby="quote-status">Continue</button></div>
          <p className="cam-help">Your photos stay on this device for the estimate. Only the parts you select and the damage type are sent.</p>
        </main>}</>}
      </section>}

      {stage === "scanning" && <section className="analysis-stage" role="main" aria-label="Preparing your estimate">
        <div className="analysis-heading"><h1>{unsurePanel ? "Checking your photos." : "Preparing your estimate."}</h1><p role="status">{unsurePanel ? "This takes a few seconds." : photoScan ? "Using the parts you selected and the damage in your photos." : "Using the panels and damage types you selected."}</p></div>
        <figure className="scan-figure">
          {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the customer's own photo */}
          <div className="scan-view">{featured && <img src={featured.url} alt={`Repair photo for ${displayName(selected[0], selected)}`}/>}<span className="scan-corners" aria-hidden="true"/><span className="scan-light" aria-hidden="true"/></div>
          <figcaption><span>{selected[0] ? vehicleWording(vehicle, partLabel(selected[0].panel)) : ""}</span><span>{totalPhotos === 1 ? "1 photo" : `${totalPhotos} photos`}</span></figcaption>
        </figure>
        <div className="scan-footer"><span className="scan-mark" aria-hidden="true"/><span>{unsurePanel ? "A technician looks at your photos and sends you a price." : photoScan ? "If the AI can’t see the damage clearly, the price comes from the parts you selected." : "Example of the AI photo scan. The price doesn’t use your photos yet."}</span></div>
      </section>}

      {stage === "estimate" && <section className="assessment" role="main" aria-labelledby="estimate-title">
        {outcome?.kind === "technician" ? <div className="cam-title"><h1 id="estimate-title" tabIndex={-1}>A technician will price this</h1><p>They look at your photos, work out which panel it is and send you a price.</p></div>
          : <div className="cam-title"><p className="preliminary-badge">Preliminary estimate</p><h1 id="estimate-title" tabIndex={-1}>Your repair estimate</h1><p>For the damage you selected.</p></div>}
        <div className="estimate-content">
          {outcome?.kind === "estimate" ? <EstimateLines estimate={outcome.estimate} vehicle={vehicle} areas={selected}/> : outcome?.kind === "technician" ? <EstimateLines estimate={null} vehicle={vehicle} areas={selected}/> : <p className="estimate-unavailable" role="status">{outcome?.message}</p>}
          {ringed.length > 0 && <section className="ringed-photos" aria-labelledby="ringed-title"><h2 id="ringed-title">Damage we found in your photos</h2>
            {ringed.map(photo => <PhotoCheck key={photo.url} url={photo.url} check={photo.check!}/>)}</section>}
          <p className="estimate-note">{outcome?.kind === "technician" ? "There’s no AI price, because we would only be guessing. Send your photos, compare the prices technicians send you and choose who does the job. You don’t pay anything now." : "This is a preliminary estimate, not a confirmed price. Nearby technicians will confirm it or send their own price with a reason, and you choose who does the job."}</p>
          <AftercareNote warranty={warranty}/>
          <div className="decision-buttons">{demo && <button type="button" className="primary" onClick={() => go("offers")}>See sample technician offers</button>}<button type="button" className={demo ? "secondary" : "primary"} onClick={sendToTechnicians}>Send to technicians</button><button type="button" className="secondary" onClick={() => go("")}>Edit panels and photos</button></div>
          <div className="estimate-foot"><Link href="/">Back to Skycar</Link></div>
        </div>
      </section>}

      {stage === "demo" && <DemoJourney job={demoJob} step={step} go={go} onRestart={startAgain}/>}
    </article>
  </div>;
}

/** The panel that lights up under the tapping finger on each side of the car. */
const TEACHING: Record<View, string> = { right: "right-front-door", left: "left-front-door", front: "front-whole", rear: "rear-whole" };

function TapFinger() {
  return <svg className="tap-finger" viewBox="0 0 48 60"><path d="M17 4.5a5 5 0 0 1 10 0V25l12.2 2.6A6 6 0 0 1 44 34l-1.6 13.4A11 11 0 0 1 31.500 57H23a11 11 0 0 1-8.700-4.300L3.600 38.400a4.300 4.300 0 0 1 6.300-5.800L17 38Z" fill="#fff" stroke="#15181b" strokeWidth="2.500" strokeLinejoin="round"/></svg>;
}

/** Without an estimate it shows each repair with its photos, for a technician to price. */
function EstimateLines({ estimate, vehicle, areas }: { estimate: Estimate | null; vehicle: Vehicle; areas: Area[] }) {
  const total = estimate && estimate.low_cents !== null && estimate.high_cents !== null ? formatRange(estimate.low_cents, estimate.high_cents) : null;
  return <>
    <div className="estimate-lines">{[...new Set(areas.map(area => area.panel))].map(panel => <section className="repair-card" key={panel}>
      <h2>{vehicleWording(vehicle,partLabel(panel))}</h2>
      {areas.filter(area => area.panel === panel).map(area => <div className="repair-pair" key={area.id}>{PHOTO_VIEWS.filter(view => area.photos[view]).map(view => <figure key={view}>
        {/* eslint-disable-next-line @next/next/no-img-element -- customer's local photos */}
        <img src={area.photos[view].url} alt={photoLabel(view, photoCount(area)) + " of " + partLabel(panel)}/><figcaption>{photoLabel(view, photoCount(area))}</figcaption>
      </figure>)}</div>)}
      {!estimate && <div className="estimate-row"><strong>Technician to price</strong></div>}
      {estimate?.lines.filter(line => line.panel === panel).map((line, index) => <div className="estimate-row" key={`${line.panel}-${index}`}>
      <span>{line.note && <small>{line.note}</small>}<strong>{vehicleWording(vehicle, line.label)}</strong></span>
      <span>{line.low_cents !== null && line.high_cents !== null ? formatRange(line.low_cents, line.high_cents) : "Technician to price"}</span>
    </div>)}</section>)}{estimate?.lines.filter(line => !areas.some(area => area.panel === line.panel)).map((line,i) => <div key={i} className="estimate-row"><strong>{line.label}</strong>{line.low_cents !== null && line.high_cents !== null ? formatRange(line.low_cents,line.high_cents) : "Technician to price"}</div>)}</div>
    {estimate && <div className="estimate-sum"><span>{estimate.status === "needs_review" && total ? "Estimate for the priced parts" : "Estimated total"}</span><strong aria-live="polite">{total ?? "Technician to price"}</strong></div>}
    {total && estimate?.basis === "customer_total" && <p className="estimate-fees">All fees and GST included</p>}
    {estimate?.source === "preview" && <p className="estimate-source">Test preview: the AI quoting service isn’t connected yet, so this range comes from typical Skycar quotes.</p>}
  </>;
}
