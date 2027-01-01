"use client";

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { QUOTE_HANDOFF_KEY } from '@/domain/quoting/estimate';
import { checkCoverage, isPostcodeShape, normalisePostcode, type CoverageOutcome } from '@/domain/care/coverage';
import { carSize, cleaningPackage, planText, readCleaningChoice, readPlanWeeks } from '@/domain/care/cleaning.mjs';
import { garageCarId } from '@/domain/care/service-choices';
import type { SupportContact } from '@/domain/care/support-contact';
import { CoverageConfirmed, CoverageNotice, CoveragePostcodeError } from './coverage-notice';
import { heldPhotos, heldPhotoGroups, holdPhotos } from '../quoting/photo-handoff';
import { SavedTechnicianChoice } from './saved-technicians';
import { MobileService } from './mobile-service';
import { photoLabel, panelHeading, photoSlots, type PhotoGroup } from "@/domain/quoting/repair-photos";
import { PhotoPreview, DamagePhotos } from './damage-photos';
import { SendingPhotos } from './sending-photos';
import { preparePhoto } from './prepare-photo';
import { AppIcon } from '@/components/app-icon';
import { KeepInGarage } from '@/features/garage/guest-bookings';
import { scannedCar } from '@/features/garage/use-garage-cars';
import './request-form.css';
import './guest-request-form.css';
import { SkycarHome } from '@/components/skycar-logo';
import { asksWhen, findGuestRequest, sendGuestRequest, type GuestAttempt, type GuestReceipt } from './guest-send';
import { useKeepChecking, useSlow } from './keep-checking';
import { forgetSending, rememberSending, rememberSent } from './sent-requests';
import { SignalNote } from './signal-note';
import { YourRequest } from './your-request';
import { WhenNeeded, whenText, type RushChoice, type When } from './when-needed';

const steps = ['Your car', 'Location', 'Contact'];
export function GuestRequestForm({ initialService = 'repair', supportContact = null, fromQuote = false, fromScan = false, accountsOpen = false, other = false, rush = null }: { rush?: RushChoice | null; initialService?: 'repair' | 'cleaning'; supportContact?: SupportContact | null; fromQuote?: boolean; fromScan?: boolean; accountsOpen?: boolean; other?: boolean }) {
  const router = useRouter();
  const description = useRef<HTMLTextAreaElement>(null);
  const vehicle = useRef<HTMLInputElement>(null);
  const estimateAreas = useRef<unknown[] | null>(null);
  const photoChecks = useRef<unknown[]>([]);
  // The cleaning package and car size chosen from the price list (D-027).
  const [cleaning, setCleaning] = useState<{ package: string; size: string; every_weeks?: number } | null>(null);
  // Technicians nearby already have a price for it, so a time comes next instead of a quote.
  const [priced, setPriced] = useState(false);
  // What the customer already told us on the screens before this one. The form then only asks for the rest:
  // no second choice of service or car, and no Location step when the area is already given.
  const [known, setKnown] = useState<{ place: string } | null>(null);
  // The Garage car this booking is for. It is then saved to the customer's account, which already has their email.
  const [garageCar, setGarageCar] = useState<string | null>(null);
  // Arriving from the quote screen (#205) or the car scan: start with the car and work the customer chose there.
  useEffect(() => {
    if (!fromQuote && !fromScan) return;
    try {
      const handoff = JSON.parse(sessionStorage.getItem(QUOTE_HANDOFF_KEY) ?? 'null');
      if (!handoff) { if (fromScan) router.replace('/care/start'); return; }
      const placed = typeof handoff.suburb === 'string' && handoff.suburb.trim().length >= 2 && isPostcodeShape(normalisePostcode(handoff.postcode));
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage can only be read after the page has loaded
      setKnown({ place: placed ? `${handoff.suburb.trim()} ${normalisePostcode(handoff.postcode)}` : '' });
      setGarageCar(garageCarId(handoff.vehicle_id) ?? null);
      if (Array.isArray(handoff?.areas)) estimateAreas.current = handoff.areas;
      if (Array.isArray(handoff?.checks)) photoChecks.current = handoff.checks;
      if (handoff.cleaning) try { const { every_weeks: every, ...choice } = handoff.cleaning, weeks = readPlanWeeks(every); setCleaning({ ...readCleaningChoice(choice), ...(weeks ? { every_weeks: weeks } : {}) }); setPriced(handoff.priced === true); } catch { /* they can choose on the booking page */ }
      if (typeof handoff?.vehicle === 'string' && vehicle.current && !vehicle.current.value) vehicle.current.value = handoff.vehicle.slice(0, 160);
      for (const name of ['suburb', 'postcode']) {
        const field = form.current?.elements.namedItem(name);
        if (typeof handoff?.[name] === 'string' && field instanceof HTMLInputElement && !field.value) field.value = handoff[name].slice(0, 100);
      }
      if (typeof handoff?.description === 'string' && description.current && !description.current.value) description.current.value = handoff.description.slice(0, 2000);
    } catch { /* the customer can still describe the damage themselves */ }
  }, [fromQuote, fromScan, router]);
  // When the customer needs it. The 24-hour service is for repairs and "something else" (docs/RUSH_SERVICE.md).
  const [when, setWhen] = useState<When>({ window: 'flexible', day: '' });
  const [step, setStep] = useState(0);
  const [photos,setPhotos] = useState<File[]>([]);
  // Every photo is on the screen before the request can be sent (Marcel, 29 December 2026).
  const [shownPhotos,setShownPhotos] = useState<ReadonlySet<File>>(new Set());
  const allShown = photos.every(photo => shownPhotos.has(photo));
  const [preparing,setPreparing] = useState(false);
  const [photoNote,setPhotoNote] = useState('');
  const [summary,setSummary] = useState<Record<string,string>>({});
  const [paired, setPaired] = useState<PhotoGroup[]>([]);
  const [missingPair, setMissingPair] = useState(false);
  useEffect(() => {
    if (!fromQuote) return;
    let current = true;
    void (async () => {
      const held = heldPhotos(), groups = heldPhotoGroups();
      let expected = 0;
      try { expected = Number(JSON.parse(sessionStorage.getItem(QUOTE_HANDOFF_KEY) ?? 'null')?.photos) || 0; } catch { /* no handoff */ }
      if (!current) return;
      if (!held.length || (expected && held.length !== expected)) {
        setMissingPair(true); setPhotoNote('Your repair photos are missing. Return to the camera to add a photo of each panel.'); return;
      }
      setPreparing(true);
      try {
        const ready: File[] = [];
        const budget = Math.min(900_000, Math.floor(2_450_000 / held.length));
        for (const photo of held) {
          ready.push(await preparePhoto(photo, `damage-${ready.length + 1}.jpg`, false, budget));
          if (!current) return;
        }
        setPhotos(ready); setPaired(groups); setMissingPair(false);
      } catch {
        if (current) { setMissingPair(true); setPhotoNote('A repair photo could not be prepared. Return to the camera and replace it.'); }
      } finally { if (current) setPreparing(false); }
    })();
    return () => { current = false; };
  }, [fromQuote]);
  const [service, setService] = useState(initialService);
  const rushChoice = service === 'repair' ? rush : null;
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [reason, setReason] = useState<'signal' | 'busy'>('signal');
  const [message, setMessage] = useState('');
  const [receipt, setReceipt] = useState<GuestReceipt | null>(null);
  const [sentEmail, setSentEmail] = useState('');
  const [checking, setChecking] = useState(false);
  const [postcodeError, setPostcodeError] = useState(false);
  const [coverage, setCoverage] = useState<Extract<CoverageOutcome, { kind: 'out_of_area' | 'unknown' }> | null>(null);
  const [areaStatus, setAreaStatus] = useState<{ postcode: string } | null>(null);
  const checkingNow = useRef(false);
  // The service the customer has selected right now. State read inside an async check is the value from the
  // render that started it, so a late answer is compared against this ref instead.
  const serviceNow = useRef(initialService);
  const decided = useRef(new Set<string>());
  const postcodeInput = useRef<HTMLInputElement>(null);
  const attempt = useRef<GuestAttempt | null>(null);
  // True once an answer was lost: the request may already be saved.
  const lost = useRef(false);
  const receiptBox = useRef<HTMLElement>(null);
  // The customer is at the bottom of a long form: bring the good news into view.
  useEffect(() => { if (receipt) receiptBox.current?.scrollIntoView({ block: 'start' }); }, [receipt]);
  const sending = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const stepTitle = useRef<HTMLHeadingElement>(null);

  // The steps this customer sees. Location (1) is left out once the area is known, and comes back if it needs changing.
  const shown = known?.place && step !== 1 ? [0, 2] : [0, 1, 2];
  const position = shown.indexOf(step);

  function moveTo(next: number) {
    setCoverage(null); setPostcodeError(false);
    // FormData skips the area while its check is still switching the fields back on, so read those two directly.
    const typed = (name: string) => { const field = form.current?.elements.namedItem(name); return field instanceof HTMLInputElement ? field.value.trim() : ''; };
    if (form.current) setSummary({ ...Object.fromEntries([...new FormData(form.current)].filter((entry): entry is [string,string] => typeof entry[1] === 'string')), suburb: typed('suburb'), postcode: typed('postcode') });
    setStep(next);
    requestAnimationFrame(() => {
      // Move focus to the new step's title only if the customer has not already moved into a field on the new step: the frame
      // runs after the step is shown, and taking focus then would swallow what they are typing.
      const active = document.activeElement;
      const typing = (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) && !active.closest('fieldset[hidden]');
      if (typing) return;
      stepTitle.current?.focus({ preventScroll: true });
      stepTitle.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  }
  function validate(index: number) {
    const fields = form.current?.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`fieldset[data-step="${index}"] input,fieldset[data-step="${index}"] select,fieldset[data-step="${index}"] textarea`);
    if (!fields) return false;
    for (const field of fields) {
      // Native minlength checks do not reliably run for programmatically restored values.
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
        field.setCustomValidity(field.minLength > 0 && field.value.length > 0 && field.value.length < field.minLength ? `Please enter at least ${field.minLength} characters.` : '');
      }
      if (!field.checkValidity()) {
        setStep(index);
        requestAnimationFrame(() => { field.focus(); field.reportValidity(); });
        return false;
      }
    }
    return true;
  }
  // The cache key carries the service as well as the postcode: an answer for repair says nothing about cleaning.
  function areaKey() { return `${serviceNow.current}:${normalisePostcode(postcodeInput.current?.value)}`; }
  const [savedTechnician, setSavedTechnician] = useState('');
  function clearArea() { setSavedTechnician(''); setCoverage(null); setPostcodeError(false); setAreaStatus(null); }
  // Runs when the customer continues from the Location step. Only an in-area decision moves on; out of area
  // and unknown (unavailable) both stop here with their own message.
  async function gateArea() {
    if (checkingNow.current) return;
    const postcode = normalisePostcode(postcodeInput.current?.value);
    if (!isPostcodeShape(postcode)) { setPostcodeError(true); postcodeInput.current?.focus(); return; }
    const checkedService = serviceNow.current;
    const key = areaKey();
    // Keep the area shown on the first step in line with a change made on the Location step.
    const suburb = form.current?.elements.namedItem('suburb');
    if (known?.place && suburb instanceof HTMLInputElement) setKnown({ place: `${suburb.value.trim()} ${postcode}` });
    if (decided.current.has(key)) { setAreaStatus({ postcode }); moveTo(2); return; }
    checkingNow.current = true; setChecking(true); setCoverage(null); setPostcodeError(false);
    const outcome = await checkCoverage({ service: checkedService, postcode });
    checkingNow.current = false; setChecking(false);
    // The Location step may have been skipped: show it when the area needs the customer's attention.
    if (step !== 1 && outcome.kind !== 'in_area' && areaKey() === key) moveTo(1);
    // Ignore an answer for a service or postcode that is no longer the one selected, whatever the answer says.
    if (areaKey() !== key) return;
    if (outcome.kind === 'invalid_input') { setPostcodeError(true); postcodeInput.current?.focus(); return; }
    if (outcome.kind === 'out_of_area' || outcome.kind === 'unknown') { setCoverage(outcome); return; }
    decided.current.add(key); setAreaStatus({ postcode }); moveTo(2);
  }
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || preparing || missingPair || checkingNow.current || (step === 2 && !uncertain && !allShown)) return;
    if (!uncertain && step < 2) {
      if (!validate(step)) { if (step === 1) setPostcodeError(!isPostcodeShape(normalisePostcode(postcodeInput.current?.value))); return; }
      if (step === 0 && other && !photos.length) { setMessage('Please add at least one photo, so technicians can give you a price.'); return; }
      setMessage('');
      if (step === 1) void gateArea();
      else if (known?.place) { if (validate(1)) void gateArea(); }
      else moveTo(step + 1);
      return;
    }
    if (!attempt.current) {
      for (let index = 0; index < steps.length; index++) if (!validate(index)) return;
      if (!decided.current.has(areaKey())) { moveTo(1); return; }
      const fields = Object.fromEntries(new FormData(event.currentTarget));
      delete fields.saved_choice; // sent as saved_technician below
      delete fields.when; delete fields.preferred_day; // sent as needed below
      // The technician reads a Garage car's make, model and year from the Garage, so its type and colour go with the job.
      if (garageCar) { fields.description = `Car: ${String(fields.vehicle)}. ${String(fields.description)}`.slice(0, 2000); fields.vehicle_id = garageCar; }
      setSentEmail(String(fields.email ?? ''));
      // Kept beside the request for the customer's Garage. Technicians see the request only, so never the number plate.
      const scanned = garageCar || other || !(fromQuote || fromScan) ? null : scannedCar();
      attempt.current = { key: crypto.randomUUID(), body: JSON.stringify({ ...fields, ...(priced ? {} : { needed: when.window === 'rush' ? { window: 'rush', extra_cents: rush?.extra_cents } : { window: when.window, ...(when.day ? { day: when.day } : {}) } }), ...(scanned ? { car: scanned } : {}), ...(paired.length ? { photo_groups: paired } : {}), consent: fields.consent === 'on', ...(estimateAreas.current && fields.service === 'repair' ? { estimate_areas: estimateAreas.current } : {}), ...(photoChecks.current.length && photos.length && fields.service === 'repair' ? { photo_checks: photoChecks.current } : {}), ...(cleaning && fields.service === 'cleaning' ? { cleaning } : {}), ...(savedTechnician ? { saved_technician: savedTechnician } : {}) }), photos: [...photos] };
    }
    await deliver();
  }
  // Sends the held request, or finds out whether an earlier try arrived. Always the same key, so it is never sent twice.
  async function deliver() {
    const held = attempt.current;
    if (!held || sending.current) return;
    const carName = vehicle.current?.value.trim() || (other ? 'your job' : 'your car');
    sending.current = true; setBusy(true); setMessage('');
    rememberSending({ key: held.key, photos: held.photos.length, vehicle: carName });
    try {
      let answer: GuestReceipt | { message: string; retryable: boolean; code?: string } | null = lost.current ? await findGuestRequest(held.key, held.photos.length, undefined, asksWhen(held.body)) : null;
      answer ??= await sendGuestRequest(held);
      if ('id' in answer) {
        rememberSent(answer.id, carName, answer.created_at);
        setReceipt(answer); holdPhotos([]); attempt.current = null; lost.current = false; setUncertain(false);
        return;
      }
      if (answer.retryable) { lost.current = true; setReason('busy'); setUncertain(true); return; }
      // Refused. After a lost answer, make sure the earlier try wasn't saved before saying so.
      const saved = lost.current ? await findGuestRequest(held.key, held.photos.length, undefined, asksWhen(held.body)) : null;
      if (saved) { rememberSent(saved.id, carName, saved.created_at); setReceipt(saved); holdPhotos([]); }
      else {
        forgetSending(); setMessage(answer.message);
        // Signed out, or the car has left the Garage: everything stays, and it can go without the account.
        if (garageCar && ['UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND'].includes(answer.code ?? '')) setGarageCar(null);
      }
      attempt.current = null; lost.current = false; setUncertain(false);
    } catch {
      lost.current = true; setReason('signal'); setUncertain(true);
    } finally { sending.current = false; setBusy(false); }
  }
  useKeepChecking(uncertain, deliver);
  const slow = useSlow(busy);

  return <main className="care-entry-shell guest-flow" aria-busy={busy}>
    <nav className="care-entry-nav" aria-label="Main navigation"><SkycarHome/>{!other && !known && !fromQuote && <Link href="/care/request/garage" aria-label="Use my Garage">Use my Garage <span aria-hidden="true">↗</span></Link>}</nav>
    <header className="care-entry-header"><p className="eyebrow">{other ? 'NOT JUST CARS' : 'CAR CARE, WITHOUT THE RUNAROUND'}</p>{other ? <><h1>Show us what<br/><span>needs doing.</span></h1><p>A caravan, a boat, a jet ski, a sign, some shelves. Add a photo, describe it, and technicians send you their price. No account required.</p></> : known ? <><h1>Almost<br/><span>done.</span></h1><p>We’ve kept what you told us. Check it, then tell us how to reach you.{!garageCar && ' No account required.'}</p></> : <><h1>Let’s get your car<br/><span>sorted.</span></h1><p>Repair or cleaning. Start here, and we’ll review what you need. No account required.</p></>}</header>
    {!receipt && !busy && !uncertain && <YourRequest sendingOnly/>}
    {receipt ? <section ref={receiptBox} className="care-entry-state guest-receipt" role="status"><div className="guest-success-icon"><AppIcon name="check"/></div><p className="eyebrow">YOU’RE ON YOUR WAY</p>{priced ? <><h2>Now choose your time.</h2><p>Your prices are ready. Pick a technician and a free time, and you’re booked.</p></> : <><h2>Your request is in.</h2><p>We’ve saved your details{photos.length > 0 ? ' and photos' : ''}. You can close this page. {garageCar ? 'To come back, open My Jobs.' : `To come back, open Skycar on this phone and tap your ${other ? 'request' : 'car'} on the first page.`}</p><ol className="quote-journey"><li><strong>1. Technicians look at your {other ? 'photos' : 'car'}</strong><span>They send you their price.</span></li><li><strong>2. You choose a technician and a time</strong><span>Tap one of their free times, or agree on another day together.</span></li><li><strong>3. Pay to secure it</strong><span>You pay in the app, before the work starts. Skycar holds your payment until the job is done.</span></li></ol></>}<div className="guest-reference"><span>Your request reference</span><strong>{receipt.id}</strong></div>{!priced && <p>Nothing is booked and there’s nothing to pay until you choose a technician.</p>}<Link className="care-entry-button" href={`/care/journey/${encodeURIComponent(receipt.id)}`}>{priced ? 'Choose my time' : 'Track request and quotes'} <AppIcon name="arrow"/></Link>{(fromQuote || fromScan) && !garageCar && <KeepInGarage id={receipt.id} email={sentEmail} accountsOpen={accountsOpen} className="guest-secondary-link"/>}<Link className="guest-secondary-link" href="/">Back to Skycar</Link></section> : <form ref={form} className="care-entry-form guest-form" onSubmit={submit} noValidate>
      <ol className="guest-steps" aria-label="Request progress">{shown.map((index, place) => <li key={steps[index]} aria-current={index === step ? 'step' : undefined} data-complete={index < step}><span>{index < step ? <AppIcon name="check"/> : place + 1}</span>{index === 0 && (known || other) ? 'Your job' : steps[index]}</li>)}</ol>
      <div className="guest-step-heading"><p className="eyebrow">STEP {position + 1} OF {shown.length}</p><h2 ref={stepTitle} tabIndex={-1}>{[known ? 'Check your job' : other ? 'What would you like done?' : 'What needs attention?', other ? 'Where is it?' : 'Where is your car?', 'How can we reach you?'][step]}</h2><p>{[known ? 'This is what technicians will see. Change anything that isn’t right.' : other ? 'Technicians price it from your photos and your description.' : 'Choose the care you need and tell us about your car.', 'We’ll check that we cover your area.', 'Your technician sees your name and phone only once your booking is confirmed.'][step]}</p></div>
      <fieldset data-step="0" hidden={step !== 0} disabled={busy || uncertain}><legend className="sr-only">Service and vehicle</legend>
        {other && <input type="hidden" name="other" value="yes"/>}{known || other || paired.length ? <input type="hidden" name="service" value={service}/> : <div className="guest-service-options">{(['repair', 'cleaning'] as const).map(value => <label key={value} className="guest-service-choice"><input type="radio" name="service" value={value} checked={service === value} onChange={() => { serviceNow.current = value; setService(value); clearArea(); if (value === 'cleaning' && when.window === 'rush') setWhen({ window: 'flexible', day: '' }); }}/><AppIcon name={value === 'repair' ? 'garage' : 'care'}/><strong>{value === 'repair' ? 'Repair' : 'Cleaning'}</strong><span>{value === 'repair' ? 'Scratches & dents' : 'Detail & refresh'}</span><span className="guest-choice-check"><AppIcon name="check"/></span></label>)}</div>}
        {cleaning && <p className="care-help">Your choice: <strong>{cleaningPackage(cleaning.package)!.name}</strong>, {carSize(cleaning.size)!.name.toLowerCase()} car{cleaning.every_weeks ? `, ${planText(cleaning.every_weeks)}` : ''}. <Link href={`/care/cleaning?package=${cleaning.package}${cleaning.every_weeks ? `&every=${cleaning.every_weeks}` : ''}`}>Change</Link></p>}
        {known?.place && <p className="care-help">Your area: {known.place}. <button type="button" className="guest-inline-button" onClick={() => moveTo(1)}>Change area</button></p>}
        {!known && !other && <p className="care-help">Not a car? <Link href="/care/other">Get a price for anything else</Link></p>}{!known && !other && <div className="booking-vehicle-choice"><div><p className="eyebrow">CHOOSE YOUR CAR</p><strong>Enter your car below</strong><span>No account needed</span></div><Link href="/care/request/garage"><AppIcon name="garage"/><strong>Choose from Garage</strong><span>Pick a saved car. You’ll need to sign in.</span></Link></div>}<label className="care-field">{other ? 'What is it?' : 'Your car'}<input ref={vehicle} name="vehicle" required minLength={3} maxLength={160} readOnly={!!garageCar} placeholder={other ? 'For example: caravan, jet ski or shop sign' : 'Make, model and year'} autoComplete="off"/></label>{garageCar && <p className="care-help">From your Garage. You’ll find this booking in My Jobs.</p>}
        <label className="care-field">{other ? 'Describe the job' : 'What would you like done?'}<textarea ref={description} name="description" required minLength={10} maxLength={2000} rows={4} placeholder={other ? 'e.g. A 30 cm scratch along the side, white paint. Or: four metal shelves, 1.2 m long, to be painted black.' : service === 'repair' ? 'e.g. A scratch on the rear bumper and a small dent on the door.' : 'e.g. A full interior clean and an exterior detail.'}/></label>
        {photoNote && <p className="care-help" role="status">{photoNote}</p>}{missingPair ? <Link href="/care/quote">Return to the camera</Link> : fromQuote ? <section aria-label="Your repair photos">{paired.map((group,index) => <article className="repair-card" key={index}><h3>{panelHeading(group,paired,index)}</h3><div className="repair-pair">{photoSlots(paired).filter(photo => photo.area === index).map(photo => <figure key={photo.slot}><PhotoPreview file={photos[photo.slot-1]} label={photoLabel(photo.view, group.views.length)}/><figcaption>{photoLabel(photo.view, group.views.length)}</figcaption></figure>)}</div></article>)}</section> : <DamagePhotos purpose={other ? 'other' : service === 'cleaning' ? 'interior' : 'damage'} files={photos} disabled={busy || uncertain || preparing} onChange={files => { setPhotos(files); setMessage(''); }} onProcessing={setPreparing}/>}<input type="hidden" name="preferred_window" value={when.window === 'fortnight' ? 'seven_to_fourteen_days' : 'flexible'}/>{!priced && <WhenNeeded value={when} rush={rushChoice} onChange={setWhen}/>}
      </fieldset>
      <fieldset data-step="1" hidden={step !== 1} disabled={busy || uncertain || checking}><legend className="sr-only">Service area</legend><label className="care-field">Suburb<input name="suburb" required minLength={2} maxLength={100} placeholder="Your service suburb" autoComplete="address-level2"/></label><label className="care-field">Postcode<input ref={postcodeInput} name="postcode" required pattern="[0-9]{4}" maxLength={4} inputMode="numeric" placeholder="4-digit postcode" autoComplete="postal-code" onChange={clearArea} aria-invalid={postcodeError} aria-describedby={postcodeError ? 'guest-postcode-error' : undefined}/></label>{postcodeError && <CoveragePostcodeError id="guest-postcode-error"/>}{coverage && step === 1 && <CoverageNotice outcome={coverage} contact={supportContact} busy={checking} onRetry={() => void gateArea()} onChangePostcode={() => postcodeInput.current?.focus()}/>}<MobileService service={service}/></fieldset>
      <fieldset data-step="2" hidden={step !== 2} disabled={busy || uncertain}><legend className="sr-only">Contact details</legend><section className="booking-summary" aria-label="Request summary"><p className="eyebrow">YOUR REQUEST AT A GLANCE</p><strong>{summary.vehicle}</strong><p>{other ? "Repair or painting" : service === "repair" ? "Repair" : "Cleaning"} · {summary.suburb} {summary.postcode} · {photos.length} photo{photos.length !== 1 ? "s" : ""}</p><p>{summary.description}</p>{photos.length > 0 && <SendingPhotos files={photos} ready={allShown} onShown={file => setShownPhotos(current => new Set(current).add(file))}/>}<p hidden={priced}>{whenText(when, rush)}</p>{areaStatus && <CoverageConfirmed postcode={areaStatus.postcode}/>}<button type="button" onClick={() => moveTo(0)}>{other ? 'Edit your job' : 'Edit car and details'}</button></section>{step === 2 && !other && <SavedTechnicianChoice service={service} postcode={areaStatus?.postcode ?? ""} value={savedTechnician} onChange={setSavedTechnician}/>}<label className="care-field">Name<input name="name" required minLength={2} maxLength={100} autoComplete="name" placeholder="Your name"/></label>{!garageCar && <label className="care-field">Email<input type="email" name="email" required maxLength={254} autoComplete="email" placeholder="you@example.com"/></label>}<label className="care-field">Phone<input type="tel" name="phone" required minLength={8} maxLength={24} autoComplete="tel" placeholder="Your contact number"/></label><label className="guest-consent"><input type="checkbox" name="consent" required/> I agree that Skycar may contact me about this service request.</label><div className="guest-trust-note"><AppIcon name="shield"/><p>Kept private with your request.{!garageCar && ' This doesn’t create an account.'}{!garageCar && accountsOpen && (fromQuote || fromScan) && ' We keep your car and number plate with it, ready for your Garage if you want one. Technicians don’t see the plate.'} Our <a href="/terms" target="_blank">terms</a> and <a href="/privacy" target="_blank">privacy page</a> apply.</p></div></fieldset>
      {message && !uncertain && <div className="care-entry-warning" role="alert"><p>{message}</p></div>}
      {uncertain ? <SignalNote title="Still sending your request">{reason === 'signal' ? 'Your signal is weak.' : 'Skycar is slow to answer right now.'} Keep this page open and we’ll keep trying by ourselves. Your details{photos.length > 0 ? ' and photos' : ''} are safe, and nothing is sent twice.</SignalNote>
        : slow && <SignalNote title="Still sending your request">Your connection is slow{photos.length > 0 ? ', and photos take a little longer' : ''}. Please keep this page open. We’ll tell you as soon as it’s in.</SignalNote>}
      <div className="guest-flow-actions">{step > 0 && <button className="guest-back" type="button" disabled={busy || uncertain} onClick={() => moveTo(step === 2 && known?.place ? 0 : step - 1)}>Back</button>}<button className="care-entry-button" type="submit" disabled={busy || preparing || missingPair || checking || (step === 2 && !uncertain && !allShown)}>{busy ? 'Sending…' : checking ? 'Checking your area…' : uncertain ? 'Try now' : step < 2 ? 'Continue' : priced ? 'See my times' : 'Send my request'}<AppIcon name="arrow"/></button></div>
      <details className="booking-explainer" hidden={priced}><summary>How does a request become a booking?</summary><p>Technicians near you look at your details and photos and send their price. You choose one, agree on a day and time together, and then pay in the app.</p><p>No payment is taken here.</p></details><p className="care-entry-boundary">{priced ? 'You see your technicians and times next. No payment is taken here.' : step === 2 ? 'Sending a request is free, and you decide later whether to go ahead.' : garageCar ? 'No payment taken here.' : 'No account needed. No payment taken here.'}</p>
    </form>}
  </main>;
}
