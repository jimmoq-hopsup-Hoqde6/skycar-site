"use client";

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { QUOTE_HANDOFF_KEY } from '@/domain/quoting/estimate';
import { checkCoverage, isPostcodeShape, normalisePostcode, type CoverageOutcome } from '@/domain/care/coverage';
import { carSize, cleaningPackage, readCleaningChoice } from '@/domain/care/cleaning.mjs';
import { guestReceipt } from '@/domain/care/guest.mjs';
import type { SupportContact } from '@/domain/care/support-contact';
import { CoverageConfirmed, CoverageNotice, CoveragePostcodeError } from './coverage-notice';
import { heldPhotos, holdPhotos } from '../quoting/photo-handoff';
import { SavedTechnicianChoice } from './saved-technicians';
import { MobileService } from './mobile-service';
import { DamagePhotos } from './damage-photos';
import { preparePhoto } from './prepare-photo';
import { AppIcon } from '@/components/app-icon';
import { AddScannedCar } from '@/features/garage/add-scanned-car';
import './request-form.css';
import './guest-request-form.css';
import { SkycarHome } from '@/components/skycar-logo';

type Receipt = { id: string; stage: string; created_at: string };
const steps = ['Your car', 'Location', 'Contact'];
const windowLabels: Record<string, string> = {
  flexible: 'Flexible timing',
  one_to_two_business_days: 'Within 1–2 business days',
  seven_to_fourteen_days: 'Within 7–14 days',
};
export function GuestRequestForm({ initialService = 'repair', supportContact = null, fromQuote = false, fromScan = false, accountsOpen = false }: { initialService?: 'repair' | 'cleaning'; supportContact?: SupportContact | null; fromQuote?: boolean; fromScan?: boolean; accountsOpen?: boolean }) {
  const description = useRef<HTMLTextAreaElement>(null);
  const vehicle = useRef<HTMLInputElement>(null);
  const estimateAreas = useRef<unknown[] | null>(null);
  const photoChecks = useRef<unknown[]>([]);
  // The cleaning package and car size chosen from the price list (D-027).
  const [cleaning, setCleaning] = useState<{ package: string; size: string } | null>(null);
  // Technicians nearby already have a price for it, so a time comes next instead of a quote.
  const [priced, setPriced] = useState(false);
  // What the customer already told us on the screens before this one. The form then only asks for the rest:
  // no second choice of service or car, and no Location step when the area is already given.
  const [known, setKnown] = useState<{ place: string } | null>(null);
  // Arriving from the quote screen (#205) or the car scan: start with the car and work the customer chose there.
  useEffect(() => {
    if (!fromQuote && !fromScan) return;
    try {
      const handoff = JSON.parse(sessionStorage.getItem(QUOTE_HANDOFF_KEY) ?? 'null');
      if (!handoff) return;
      const placed = typeof handoff.suburb === 'string' && handoff.suburb.trim().length >= 2 && isPostcodeShape(normalisePostcode(handoff.postcode));
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage can only be read after the page has loaded
      setKnown({ place: placed ? `${handoff.suburb.trim()} ${normalisePostcode(handoff.postcode)}` : '' });
      if (Array.isArray(handoff?.areas)) estimateAreas.current = handoff.areas;
      if (Array.isArray(handoff?.checks)) photoChecks.current = handoff.checks;
      if (handoff.cleaning) try { setCleaning(readCleaningChoice(handoff.cleaning)); setPriced(handoff.priced === true); } catch { /* they can choose on the booking page */ }
      if (typeof handoff?.vehicle === 'string' && vehicle.current && !vehicle.current.value) vehicle.current.value = handoff.vehicle.slice(0, 160);
      for (const name of ['suburb', 'postcode']) {
        const field = form.current?.elements.namedItem(name);
        if (typeof handoff?.[name] === 'string' && field instanceof HTMLInputElement && !field.value) field.value = handoff[name].slice(0, 100);
      }
      if (typeof handoff?.description === 'string' && description.current && !description.current.value) description.current.value = handoff.description.slice(0, 2000);
    } catch { /* the customer can still describe the damage themselves */ }
  }, [fromQuote, fromScan]);
  const [step, setStep] = useState(0);
  const [photos,setPhotos] = useState<File[]>([]);
  const [preparing,setPreparing] = useState(false);
  const [photoNote,setPhotoNote] = useState('');
  const [summary,setSummary] = useState<Record<string,string>>({});
  // The photos taken on the quote screen come along, so the customer never adds them twice.
  useEffect(() => {
    if (!fromQuote) return;
    let current = true, taken = 0;
    try { taken = Number(JSON.parse(sessionStorage.getItem(QUOTE_HANDOFF_KEY) ?? 'null')?.photos) || 0; } catch { /* nothing to compare with */ }
    void (async () => {
      const held = heldPhotos(), ready: File[] = [];
      if (held.length) setPreparing(true);
      for (const photo of held) {
        try { ready.push(await preparePhoto(photo, `damage-${ready.length + 1}.jpg`)); } catch { /* counted in the note below */ }
        if (!current) return;
      }
      if (held.length) { setPhotos(ready); setPreparing(false); }
      if (taken > 0 && !ready.length) setPhotoNote('Your photos from the quote screen couldn’t be brought across. Please add them again so technicians can see the damage.');
      else if (ready.length < held.length) setPhotoNote('Some of your photos couldn’t be brought across. Check the ones below and add any that are missing.');
      else if (ready.length < taken) setPhotoNote(`A request holds ${ready.length} photos, so we chose ${ready.length} of your ${taken}. Remove one to swap it for another.`);
    })();
    return () => { current = false; };
  }, [fromQuote]);
  const [service, setService] = useState(initialService);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [slow, setSlow] = useState(false);
  const [message, setMessage] = useState('');
  const [receipt, setReceipt] = useState<Receipt | null>(null);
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
  const attempt = useRef<{ key: string; body: string; photos: File[] } | null>(null);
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
    if (sending.current || preparing || checkingNow.current) return;
    if (!uncertain && step < 2) {
      if (!validate(step)) { if (step === 1) setPostcodeError(!isPostcodeShape(normalisePostcode(postcodeInput.current?.value))); return; }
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
      attempt.current = { key: crypto.randomUUID(), body: JSON.stringify({ ...fields, consent: fields.consent === 'on', ...(estimateAreas.current && fields.service === 'repair' ? { estimate_areas: estimateAreas.current } : {}), ...(photoChecks.current.length && photos.length && fields.service === 'repair' ? { photo_checks: photoChecks.current } : {}), ...(cleaning && fields.service === 'cleaning' ? { cleaning } : {}), ...(savedTechnician ? { saved_technician: savedTechnician } : {}) }), photos: [...photos] };
    }
    sending.current = true; setBusy(true); setMessage('');
    try {
      const upload = new FormData();
      upload.set('details',attempt.current.body);
      attempt.current.photos.forEach(photo => upload.append('photos',photo));
      const withPhotos = attempt.current.photos.length > 0;
      const { key, body } = attempt.current;
      const send = async () => {
        const response = await fetch('/api/v1/care/guest-requests', {
          method: 'POST', headers: { ...(!withPhotos ? {'Content-Type':'application/json'} : {}), 'Idempotency-Key': key },
          body: withPhotos ? upload : body, cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(withPhotos ? 60_000 : 30_000),
        });
        return { response, result: await response.json() };
      };
      // On a weak signal the request often arrives but the answer doesn't. The key stays the same, so sending again only finds the saved request.
      let answer: Awaited<ReturnType<typeof send>> | null = null;
      let lost = uncertain;
      for (const wait of [2_000, 4_000, null]) {
        try { answer = await send(); break; }
        catch (error) {
          lost = true;
          if (wait === null) throw error;
          setSlow(true);
          await new Promise(resolve => setTimeout(resolve, wait));
        }
      }
      if (!answer) return;
      const { response, result } = answer;
      if (!response.ok) {
        const retryable = typeof result.error?.retryable === 'boolean' ? result.error.retryable : response.status >= 500;
        const unresolved = lost || retryable;
        setUncertain(unresolved);
        if (!unresolved) attempt.current = null;
        setMessage(unresolved && !retryable
          ? 'This retry could not confirm your earlier request. Keep checking the same request to avoid submitting it twice.'
          : typeof result.error?.message === 'string' ? result.error.message : 'Your request has not been confirmed.');
        return;
      }
      setReceipt(guestReceipt(result.data)); holdPhotos([]); attempt.current = null; setUncertain(false);
    } catch {
      setUncertain(true); setMessage('Your signal is weak, so we couldn’t confirm your request. It may already be saved. Keep this page open, find better signal and tap “Check same request”. It won’t be sent twice.');
    } finally { sending.current = false; setBusy(false); setSlow(false); }
  }

  return <main className="care-entry-shell guest-flow" aria-busy={busy}>
    <nav className="care-entry-nav" aria-label="Main navigation"><SkycarHome/><Link href="/care/request/garage" aria-label="Use my Garage">Use my Garage <span aria-hidden="true">↗</span></Link></nav>
    <header className="care-entry-header"><p className="eyebrow">CAR CARE, WITHOUT THE RUNAROUND</p>{known ? <><h1>Almost<br/><span>done.</span></h1><p>We’ve kept what you told us. Check it, then tell us how to reach you. No account required.</p></> : <><h1>Let’s get your car<br/><span>sorted.</span></h1><p>Repair or cleaning. Start here, and we’ll review what you need. No account required.</p></>}</header>
    {receipt ? <section className="care-entry-state guest-receipt" role="status"><div className="guest-success-icon"><AppIcon name="check"/></div><p className="eyebrow">YOU’RE ON YOUR WAY</p>{priced ? <><h2>Now choose your time.</h2><p>Your prices are ready. Pick a technician and a free time, and you’re booked.</p></> : <><h2>Request received.</h2><p>We’ve saved your details{photos.length > 0 ? ' and photos' : ''} for review.</p><ol className="quote-journey"><li><strong>1. Review the work</strong><span>Your details help clarify the repair or cleaning scope.</span></li><li><strong>2. Confirm a quote</strong><span>Pricing and any inspection requirements need confirmation.</span></li><li><strong>3. Arrange an expert</strong><span>Coverage, the repairer and appointment are confirmed before work starts.</span></li></ol></>}<div className="guest-reference"><span>Your request reference</span><strong>{receipt.id}</strong></div>{!priced && <p>This is a service request. Your quote and appointment still need confirmation. Keep this reference for follow-up.</p>}<Link className="care-entry-button" href={`/care/journey/${encodeURIComponent(receipt.id)}`}>{priced ? 'Choose my time' : 'Track request and quotes'} <AppIcon name="arrow"/></Link>{(fromQuote || fromScan) && <AddScannedCar accountsOpen={accountsOpen} className="guest-secondary-link"/>}<Link className="guest-secondary-link" href="/">Back to Skycar</Link></section> : <form ref={form} className="care-entry-form guest-form" onSubmit={submit} noValidate>
      <ol className="guest-steps" aria-label="Request progress">{shown.map((index, place) => <li key={steps[index]} aria-current={index === step ? 'step' : undefined} data-complete={index < step}><span>{index < step ? <AppIcon name="check"/> : place + 1}</span>{index === 0 && known ? 'Your job' : steps[index]}</li>)}</ol>
      <div className="guest-step-heading"><p className="eyebrow">STEP {position + 1} OF {shown.length}</p><h2 ref={stepTitle} tabIndex={-1}>{[known ? 'Check your job' : 'What needs attention?', 'Where is your car?', 'How can we reach you?'][step]}</h2><p>{[known ? 'This is what technicians will see. Change anything that isn’t right.' : 'Choose the care you need and tell us about your car.', 'We’ll check service coverage for your area.', 'Your details are used to follow up on this request.'][step]}</p></div>
      <fieldset data-step="0" hidden={step !== 0} disabled={busy || uncertain}><legend className="sr-only">Service and vehicle</legend>
        {known ? <input type="hidden" name="service" value={service}/> : <div className="guest-service-options">{(['repair', 'cleaning'] as const).map(value => <label key={value} className="guest-service-choice"><input type="radio" name="service" value={value} checked={service === value} onChange={() => { serviceNow.current = value; setService(value); clearArea(); }}/><AppIcon name={value === 'repair' ? 'garage' : 'care'}/><strong>{value === 'repair' ? 'Repair' : 'Cleaning'}</strong><span>{value === 'repair' ? 'Scratches & dents' : 'Detail & refresh'}</span><span className="guest-choice-check"><AppIcon name="check"/></span></label>)}</div>}
        {cleaning && <p className="care-help">Your choice: <strong>{cleaningPackage(cleaning.package)!.name}</strong>, {carSize(cleaning.size)!.name.toLowerCase()} car. <Link href="/care/cleaning">Change</Link></p>}
        {known?.place && <p className="care-help">Your area: {known.place}. <button type="button" className="guest-inline-button" onClick={() => moveTo(1)}>Change area</button></p>}
        {!known && <div className="booking-vehicle-choice"><div><p className="eyebrow">CHOOSE YOUR CAR</p><strong>Enter your car below</strong><span>Get started without an account</span></div><Link href="/care/request/garage"><AppIcon name="garage"/><strong>Choose from Garage</strong><span>Use a saved vehicle · sign-in required</span></Link></div>}<label className="care-field">Your car<input ref={vehicle} name="vehicle" required minLength={3} maxLength={160} placeholder="Make, model and year" autoComplete="off"/></label>
        <label className="care-field">What would you like done?<textarea ref={description} name="description" required minLength={10} maxLength={2000} rows={4} placeholder={service === 'repair' ? 'e.g. A scratch on the rear bumper and a small dent on the door.' : 'e.g. A full interior clean and an exterior detail.'}/></label>
        {photoNote && <p className="care-help" role="status">{photoNote}</p>}<DamagePhotos purpose={service === 'cleaning' ? 'interior' : 'damage'} files={photos} disabled={busy || uncertain || preparing} onChange={setPhotos} onProcessing={setPreparing}/><label className="care-field" hidden={priced}>When suits you?<select name="preferred_window" defaultValue="flexible"><option value="flexible">I’m flexible</option><option value="one_to_two_business_days">Within 1–2 business days</option><option value="seven_to_fourteen_days">Within 7–14 days</option></select></label><p className="care-help" hidden={priced}>Your preferred timing helps us review the request in Australia/Adelaide. It isn’t a reserved appointment.</p>
      </fieldset>
      <fieldset data-step="1" hidden={step !== 1} disabled={busy || uncertain || checking}><legend className="sr-only">Service area</legend><label className="care-field">Suburb<input name="suburb" required minLength={2} maxLength={100} placeholder="Your service suburb" autoComplete="address-level2"/></label><label className="care-field">Postcode<input ref={postcodeInput} name="postcode" required pattern="[0-9]{4}" maxLength={4} inputMode="numeric" placeholder="4-digit postcode" autoComplete="postal-code" onChange={clearArea} aria-invalid={postcodeError} aria-describedby={postcodeError ? 'guest-postcode-error' : undefined}/></label>{postcodeError && <CoveragePostcodeError id="guest-postcode-error"/>}{coverage && step === 1 && <CoverageNotice outcome={coverage} contact={supportContact} busy={checking} onRetry={() => void gateArea()} onChangePostcode={() => postcodeInput.current?.focus()}/>}<MobileService service={service}/><div className="guest-trust-note"><AppIcon name="shield"/><p>We’ll confirm coverage before arranging your service.</p></div></fieldset>
      <fieldset data-step="2" hidden={step !== 2} disabled={busy || uncertain}><legend className="sr-only">Contact details</legend><section className="booking-summary" aria-label="Request summary"><p className="eyebrow">YOUR REQUEST AT A GLANCE</p><strong>{summary.vehicle}</strong><p>{service === "repair" ? "Repair" : "Cleaning"} · {summary.suburb} {summary.postcode} · {photos.length} photo{photos.length !== 1 ? "s" : ""}</p><p>{summary.description}</p><p hidden={priced}>{windowLabels[summary.preferred_window] ?? 'Preferred timing recorded'} · Australia/Adelaide</p><p className="care-help" hidden={priced}>This preference is not a confirmed appointment.</p>{areaStatus && <CoverageConfirmed postcode={areaStatus.postcode}/>}<button type="button" onClick={() => moveTo(0)}>Edit car and details</button></section>{step === 2 && <SavedTechnicianChoice service={service} postcode={areaStatus?.postcode ?? ""} value={savedTechnician} onChange={setSavedTechnician}/>}<label className="care-field">Name<input name="name" required minLength={2} maxLength={100} autoComplete="name" placeholder="Your name"/></label><label className="care-field">Email<input type="email" name="email" required maxLength={254} autoComplete="email" placeholder="you@example.com"/></label><label className="care-field">Phone<input type="tel" name="phone" required minLength={8} maxLength={24} autoComplete="tel" placeholder="Your contact number"/></label><label className="guest-consent"><input type="checkbox" name="consent" required/> I agree that Skycar may contact me about this service request.</label><div className="guest-trust-note"><AppIcon name="shield"/><p>Saved privately with your request. Submitting does not create an account. Our <a href="/terms" target="_blank">terms</a> and <a href="/privacy" target="_blank">privacy page</a> apply.</p></div></fieldset>
      {message && <div className="care-entry-warning" role="alert"><p>{message}</p>{uncertain && <p>Your details and photos are kept.</p>}</div>}
      {slow && <p className="care-help" role="status">Your signal is slow, so we’re checking that your request arrived. Please keep this page open.</p>}
      <div className="guest-flow-actions">{step > 0 && <button className="guest-back" type="button" disabled={busy || uncertain} onClick={() => moveTo(step === 2 && known?.place ? 0 : step - 1)}>Back</button>}<button className="care-entry-button" type="submit" disabled={busy || preparing || checking}>{busy ? 'Submitting…' : checking ? 'Checking your area…' : uncertain ? 'Check same request' : step < 2 ? 'Continue' : priced ? 'See my times' : 'Send my request'}<AppIcon name="arrow"/></button></div>
      <details className="booking-explainer" hidden={priced}><summary>How does a request become a booking?</summary><p>First, your details and photos are reviewed. A quote needs to explain the proposed work, price and any inspection required. Expert availability and an appointment are then confirmed before work goes ahead.</p><p>You can review the proposed work before deciding to proceed. No payment is taken here.</p></details><p className="care-entry-boundary">{priced ? 'You see your technicians and times next. No payment is taken here.' : step === 2 ? 'Your request will be reviewed. Pricing, coverage and appointment availability need confirmation.' : 'No account needed. No payment taken here.'}</p>
    </form>}
  </main>;
}
