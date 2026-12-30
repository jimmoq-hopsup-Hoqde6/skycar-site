"use client";

// First step of a repair quote: photograph the front of the car, and Skycar names it and shows a car of the same style
// and colour to mark the damage on. Typing the plate or choosing by hand always works as well.

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { COLOURS, HOME_STATE, STATES, carLabel, readPlate, type Car, type Colour, type Identified, type Plate, type State } from "@/domain/vehicle/identify";
import { garageCar, garageColour, garageLabel, garageStyle, sameGarageCar, type GarageCar } from "@/domain/garage/car-looks";
import { AddToGarage } from "@/features/garage/add-scanned-car";
import { fillGarageLooks, rememberScannedCar, useGarageCars } from "@/features/garage/use-garage-cars";
import { VEHICLES, VEHICLE_NAMES, vehiclePicture, type Vehicle } from "@/domain/quoting/vehicles";
import { CarPicture } from "./car-paint";
import { useColourPhoto } from "./colour-photo";
import { identifyCar, Refused } from "./identify-car";
import "./car-scan.css";

/** What the rest of the quote uses. `label` is null when only the look of the car is known. */
export type ChosenCar = Readonly<{ label: string | null; style: Vehicle | null; colour: Colour | null; /** Set for a car in the customer's Garage: the booking is saved to it. */ vehicleId?: string }>;
/** The car in words for the request, with its style because a technician prices by size: "2015–2019 Mercedes-Benz GLC, white (SUV)". */
export function carText(car: ChosenCar | null): string | null {
  if (!car) return null;
  const style = car.style && VEHICLE_NAMES[car.style];
  if (car.label) return style ? `${car.label} (${style})` : car.label;
  return style && (car.colour ? `${car.colour[0].toUpperCase()}${car.colour.slice(1)} ${style === "SUV" ? style : style.toLowerCase()}` : style);
}
type Step = { at: "ask" } | { at: "type"; note?: string } | { at: "working"; photo: string | null } | { at: "answer"; result: Identified; photo: File | null } | { at: "looks"; car: ChosenCar; scanned: GarageCar | null; savedId?: string };

/** `drawn` is for a quote, where the damage is tapped on the customer's car: a type or colour nobody knows is asked for, never guessed. */
export function CarScan({ practice, drawn = false, next = "Yes, choose the damage", carId, onDone }: { practice: boolean; /** The Garage car the customer came from: used without asking. */ carId?: string; drawn?: boolean; next?: string; onDone: (car: ChosenCar | null, automatic?: boolean) => void }) {
  const { garage, add } = useGarageCars(true);
  const saved = garage.status === "ready" ? garage.cars : [];
  /** Every way of choosing ends here, so the car offered to the Garage is always the one just scanned. */
  const finish = (car: ChosenCar | null, scanned: GarageCar | null = null, savedId?: string, automatic = false) => {
    savedId ??= scanned ? saved.find(item => sameGarageCar(item, scanned))?.id : undefined;
    if (car && savedId) car = { ...car, vehicleId: savedId };
    if (drawn && !(car?.style && car.colour)) return setStep({ at: "looks", car: car ?? { label: null, style: null, colour: null }, scanned, savedId });
    rememberScannedCar(scanned); onDone(car, automatic);
  };
  const pick = (car: (typeof saved)[number], automatic = false) => finish({ label: garageLabel(car), style: garageStyle(car), colour: garageColour(car) }, null, car.id, automatic);
  const [step, setStep] = useState<Step>({ at: "ask" });
  const [plate, setPlate] = useState("");
  const [state, setState] = useState<State>(HOME_STATE);
  const [help, setHelp] = useState("");
  const preview = useRef<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const attempt = useRef(0);
  // Style and colour read from the photo stay useful when the customer then corrects the plate.
  const looks = useRef<Pick<Identified, "style" | "colour">>({ style: null, colour: null });

  useEffect(() => () => { attempt.current++; if (preview.current) URL.revokeObjectURL(preview.current); }, []);
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } heading.current?.focus({ preventScroll: true }); }, [step.at]);

  // Coming from a Garage car. If it can't be found (signed out, or no longer there), the customer picks or scans as usual.
  const came = useRef(carId);
  const waiting = !!carId && step.at === "ask" && garage.status === "loading";
  useEffect(() => {
    if (!came.current || garage.status === "loading") return;
    const own = saved.find(car => car.id === came.current);
    came.current = undefined;
    if (own) pick(own, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the Garage has answered
  }, [garage.status]);

  async function find(input: File | Plate) {
    const mine = ++attempt.current;
    setHelp("");
    if (preview.current) URL.revokeObjectURL(preview.current);
    preview.current = input instanceof File ? URL.createObjectURL(input) : null;
    if (input instanceof File) looks.current = { style: null, colour: null };
    setStep({ at: "working", photo: preview.current });
    try {
      const answer = await identifyCar(input, practice);
      if (mine !== attempt.current) return;
      const result = { ...answer, style: answer.style ?? looks.current.style, colour: answer.colour ?? looks.current.colour };
      looks.current = { style: result.style, colour: result.colour };
      if (result.plate) { setPlate(result.plate.text); setState(result.plate.state); }
      setStep({ at: "answer", result, photo: input instanceof File ? input : null });
    } catch (error) {
      if (mine !== attempt.current) return;
      const note = error instanceof Refused ? error.message : input instanceof File ? "We couldn’t use that photo. Try again, or type your number plate." : "We can’t look up your car right now. You can choose it by hand.";
      if (input instanceof File) { setHelp(note); setStep({ at: "ask" }); } else setStep({ at: "type", note });
    }
  }

  function onType(event: FormEvent) {
    event.preventDefault();
    const text = readPlate(plate);
    if (!text) { setStep({ at: "type", note: "Enter your number plate, using letters and numbers only." }); return; }
    void find({ text, state });
  }
  const file = (input: HTMLInputElement) => { const photo = input.files?.[0]; input.value = ""; if (photo) void find(photo); };
  const typeInstead = <button type="button" className="secondary" onClick={() => setStep({ at: "type" })}>Type my number plate</button>;
  const byHand = <button type="button" className="car-link" onClick={() => finish(null)}>Choose my car by hand</button>;
  const photoButtons = <div className="car-photo-actions">
    <label className="cam-file">Take photo<input type="file" accept="image/*" capture="environment" onChange={event => file(event.currentTarget)}/></label>
    <label className="cam-file cam-library">Use existing photo<input type="file" accept="image/*" onChange={event => file(event.currentTarget)}/></label>
  </div>;

  if (waiting) return <section className="car-scan"><div className="cam-title"><h1 ref={heading} tabIndex={-1}>Getting your car…</h1><p role="status">From your Garage.</p></div></section>;

  if (step.at === "working") return <section className="car-scan" aria-label="Finding your car">
    <div className="cam-title"><h1 ref={heading} tabIndex={-1}>Finding your car…</h1><p role="status">{step.photo ? "Reading the front of your car." : "Looking up your number plate."}</p></div>
    <main>{step.photo && <div className="scan-view">
      {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the customer's own photo */}
      <img src={step.photo} alt="Your photo of the car"/><span className="scan-corners" aria-hidden="true"/><span className="scan-light" aria-hidden="true"/></div>}</main>
  </section>;

  if (step.at === "type") return <section className="car-scan" aria-labelledby="car-title">
    <div className="cam-title"><h1 id="car-title" ref={heading} tabIndex={-1}>Your number plate</h1><p>We’ll find the make and model.</p></div>
    <main><form onSubmit={onType} noValidate>
      <label className="car-field">Number plate<input value={plate} onChange={event => setPlate(event.target.value)} maxLength={14} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false}/></label>
      <label className="car-field">State<select value={state} onChange={event => setState(event.target.value as State)}>{STATES.map(item => <option key={item}>{item}</option>)}</select></label>
      {step.note && <p className="car-note" role="alert">{step.note}</p>}
      <button type="submit" className="primary">Find my car</button>
    </form>
    <button type="button" className="secondary" onClick={() => setStep({ at: "ask" })}>Use a photo instead</button>{byHand}
    <p className="cam-help">{practice ? "Practice mode: try TEST123. Nothing is looked up." : "Your plate goes to PlateAPI to find your car."}</p></main>
  </section>;

  if (step.at === "looks") return <Looks known={step.car} practice={practice} heading={heading} onBack={() => setStep({ at: "ask" })} onDone={car => {
    rememberScannedCar(step.scanned && { ...step.scanned, body_style: car.style, colour: car.colour });
    // What was missing is kept, so the Garage shows the right car and nobody is asked again.
    const own = saved.find(item => step.savedId ? item.id === step.savedId : step.scanned && sameGarageCar(item, step.scanned));
    if (own && garage.status === "ready") void fillGarageLooks(own, car, garage.accountId);
    onDone(car);
  }}/>;

  if (step.at === "answer") return <Answer result={step.result} practice={practice} next={next} heading={heading} onDone={finish} onAgain={again => void find(again)} addToGarage={car => <AddToGarage car={car} photo={practice ? null : step.photo} garage={garage} add={add} className="secondary"/>} photoButtons={photoButtons} typeInstead={typeInstead} byHand={byHand}/>;

  return <section className="car-scan" aria-labelledby="car-title">
    <div className="cam-title"><h1 id="car-title" ref={heading} tabIndex={-1}>{saved.length ? "Which car is it?" : "Scan the front of your car"}</h1><p>{saved.length ? "Pick one from your Garage, or scan another." : "One photo, and we’ll find your make and model."}</p></div>
    {!saved.length && <div className="car-stage">
      <svg viewBox="0 0 1000 563" role="img" aria-label="Example front photo of a car on a driveway with its number plate clearly visible">
        <image href="/images/scan-front-driveway.webp" width="1000" height="563"/>
      </svg>
      <span className="scan-corners" aria-hidden="true"/>
    </div>}
    <main>
      {saved.length > 0 && <div className="car-saved" role="group" aria-label="Your Garage">{saved.map(car => <button key={car.id} type="button" onClick={() => pick(car)}>
        <strong>{garageLabel(car)}</strong>{car.registration && <span>{car.registration}{car.registration_state && ` · ${car.registration_state}`}</span>}</button>)}</div>}
      {saved.length > 0 && <h2>Scan another car</h2>}
      <p>Stand in front of the car and fit the whole front in, with the number plate easy to read.</p>
      {help && <p className="car-note" role="alert">{help}</p>}
      {photoButtons}{typeInstead}{byHand}
      <p className="cam-help">{practice ? "Practice mode: your photo stays on this device and you’ll see an example car."
        : <>Your photo goes to Anthropic’s AI to read the plate, style and colour. The plate then goes to PlateAPI to find your car. <Link href="/privacy" target="_blank">Privacy</Link></>}</p>
    </main>
  </section>;
}

/** Asks only for what isn't known yet. The car appears once both are chosen. */
function Looks({ known, practice, heading, onBack, onDone }: { known: ChosenCar; practice: boolean; heading: React.RefObject<HTMLHeadingElement | null>; onBack: () => void; onDone: (car: ChosenCar) => void }) {
  const [style, setStyle] = useState(known.style), [picked, setPicked] = useState<string>(known.colour ?? ""), [help, setHelp] = useState("");
  const colour = COLOURS.find(name => name === picked) ?? null;
  const photo = useColourPhoto(read => { setPicked(read); setHelp(""); });
  const title = !known.style && !known.colour ? "What does your car look like?" : known.style ? "What colour is your car?" : "What type of car is it?";
  function done() {
    if (!style || !picked) return setHelp(!style && !picked ? "Choose the type and colour first." : style ? "Choose the colour first." : "Choose the type first.");
    onDone({ ...known, style, colour, label: known.label && colour && !known.colour ? `${known.label}, ${colour}` : known.label });
  }
  return <section className="car-scan" aria-labelledby="car-title">
    <div className="cam-title"><h1 id="car-title" ref={heading} tabIndex={-1}>{title}</h1><p>{known.label ?? "So you can mark the damage on the right car."}</p></div>
    {!known.style && <div className="vehicle-types" role="group" aria-label="Vehicle type">{VEHICLES.map(key => <button key={key} type="button" aria-pressed={style === key} onClick={() => { setStyle(key); setHelp(""); }}>
      <Image src={vehiclePicture(key, "right")} alt="" width={160} height={90} sizes="80px"/>{VEHICLE_NAMES[key]}</button>)}</div>}
    {style && colour && <div className="car-stage"><svg viewBox="0 0 1000 562.5" role="img" aria-label={`Example ${colour} ${style === "suv" ? "SUV" : VEHICLE_NAMES[style].toLowerCase()}`}><CarPicture vehicle={style} view="right" colour={colour} id="car-looks"/></svg></div>}
    <main>
      {!known.style && <p>Not listed? Choose the closest type.</p>}
      {!known.colour && <label className="car-field">Colour<select value={picked} onChange={event => { photo.forget(); setPicked(event.target.value); setHelp(""); }}>
        <option value="">Choose colour</option>{COLOURS.map(name => <option key={name} value={name}>{name[0].toUpperCase() + name.slice(1)}</option>)}<option value="other">Another colour</option></select></label>}
      {!known.colour && !practice && <>{photo.field}<button type="button" className="secondary" disabled={photo.reading} onClick={photo.choose}>{photo.reading ? "Reading your photo…" : "Get the colour from a photo"}</button>
        <p className="cam-help" role="status">{photo.note || "Use a photo of the whole car. Anthropic’s AI reads the colour."}</p></>}
      {picked === "other" && <p className="cam-help">We’ll show an example car. Its colour won’t match yours.</p>}
      {help && <p className="car-note" role="alert">{help}</p>}
      <button type="button" className="primary" onClick={done}>Choose the damage</button>
      <button type="button" className="car-link" onClick={onBack}>Back</button>
    </main>
  </section>;
}

function Answer({ result, practice, next, heading, onDone, onAgain, addToGarage, photoButtons, typeInstead, byHand }: {
  result: Identified; practice: boolean; next: string; heading: React.RefObject<HTMLHeadingElement | null>; onDone: (car: ChosenCar, scanned?: GarageCar | null) => void; onAgain: (plate: Plate) => void; addToGarage: (car: GarageCar) => React.ReactNode;
  photoButtons: React.ReactNode; typeInstead: React.ReactNode; byHand: React.ReactNode;
}) {
  const { cars, style, colour, plate } = result;
  const forGarage = (car: Car | null) => car && plate && garageCar(car, plate, style, colour);
  const choose = (car: Car | null) => onDone({ label: car && carLabel(car, colour), style, colour }, forGarage(car));
  const only = cars.length === 1 ? forGarage(cars[0]) : null;
  const looks = style ? `${colour ? `${colour} ` : ""}${style === "suv" ? "SUV" : VEHICLE_NAMES[style].toLowerCase()}` : null;
  const plateText = plate && `${plate.text} · ${plate.state}`;
  const problem = result.status === "unreadable" ? "We couldn’t read the number plate in that photo."
    : result.status === "not_found" ? `We found no car for ${plateText}. Check the plate and state.`
    : result.wait ? "Please wait a minute and try again, or choose your car by hand."
    : `We read ${plateText}, but can’t look up the car right now.`;
  const title = cars.length === 1 ? carLabel(cars[0], colour) : cars.length ? "Which one is yours?" : looks ? `Looks like ${/^[aeiou]/.test(looks) || looks === "SUV" ? "an" : "a"} ${looks}` : result.wait ? "We need a minute" : "We couldn’t find your car";
  return <section className="car-scan" aria-labelledby="car-title">
    <div className="cam-title"><h1 id="car-title" ref={heading} tabIndex={-1}>{title}</h1><p role="status">{cars.length ? `Is this your car? Found from number plate ${plateText}.` : problem}</p></div>
    {style && colour && <div className="car-stage"><svg viewBox="0 0 1000 562.5" role="img" aria-label={`Example ${looks}`}><CarPicture vehicle={style} view="right" colour={colour} id="car-answer"/></svg></div>}
    <main>
      {practice && <p className="car-practice">Practice example. This wasn’t read from your photo or looked up.</p>}
      {cars.length > 1 && <div className="car-options">{cars.map(car => <button key={carLabel(car, null)} type="button" className="secondary" onClick={() => choose(car)}>{carLabel(car, null)}</button>)}</div>}
      {cars.length === 1 && <button type="button" className="primary" onClick={() => choose(cars[0])}>{next}</button>}
      {only && addToGarage(only)}
      {!cars.length && looks && <button type="button" className="primary" onClick={() => choose(null)}>{next.replace(/^Yes, (.)/, (_, letter: string) => letter.toUpperCase())}</button>}
      {result.wait && plate && <button type="button" className="secondary" onClick={() => onAgain(plate)}>Try again</button>}
      {!cars.length && result.status === "unreadable" && photoButtons}
      {cars.length ? <button type="button" className="secondary" onClick={() => onDone({ label: null, style, colour })} hidden={cars.length === 1}>None of these</button> : null}
      {typeInstead}{byHand}
      {style && colour && <p className="cam-help">The picture shows the style of car, not your exact model.</p>}
    </main>
  </section>;
}
