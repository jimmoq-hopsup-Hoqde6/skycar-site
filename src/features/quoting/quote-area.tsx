"use client";

// After the photos and before any price: is the car somewhere Skycar covers? The full address waits until booking.

import { useRef, useState, type FormEvent } from "react";
import { checkCoverage, isPostcodeShape, normalisePostcode, type CoverageOutcome, type CoverageService } from "@/domain/care/coverage";
import type { SupportContact } from "@/domain/care/support-contact";
import { MobileService } from "@/features/care/mobile-service";
import { CoverageNotice, CoveragePostcodeError } from "@/features/care/coverage-notice";

export type Place = Readonly<{ suburb: string; postcode: string }>;

export function QuoteArea({ place, contact, service = "repair", priced = true, onDone, onBack }: { place: Place | null; service?: CoverageService; /** False when a technician sets the price, so none is promised here. */ priced?: boolean; contact: SupportContact | null; onDone: (place: Place) => void; onBack: () => void }) {
  const [suburb, setSuburb] = useState(place?.suburb ?? "");
  const [postcode, setPostcode] = useState(place?.postcode ?? "");
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Extract<CoverageOutcome, { kind: "out_of_area" | "unknown" }> | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function check(event?: FormEvent) {
    event?.preventDefault();
    if (busy) return;
    const code = normalisePostcode(postcode);
    setOutcome(null); setInvalid(!isPostcodeShape(code));
    if (!isPostcodeShape(code)) { input.current?.focus(); return; }
    setBusy(true);
    const answer = await checkCoverage({ service, postcode: code });
    setBusy(false);
    if (answer.kind === "in_area") onDone({ suburb: suburb.trim(), postcode: code });
    else if (answer.kind === "invalid_input") setInvalid(true);
    else setOutcome(answer);
  }
  return <section className="car-scan" aria-labelledby="area-title">
    <div className="cam-title"><h1 id="area-title">Where is your car?</h1><p>{priced ? "We’ll check we cover your area before showing a price." : "We’ll check we cover your area."}</p></div>
    <main>
      <form onSubmit={check} noValidate>
        <label className="car-field">Suburb<input className="plain" value={suburb} onChange={event => setSuburb(event.target.value)} maxLength={100} autoComplete="address-level2" disabled={busy}/></label>
        <label className="car-field">Postcode<input ref={input} className="plain" value={postcode} onChange={event => { setPostcode(event.target.value); setInvalid(false); setOutcome(null); }} maxLength={4} inputMode="numeric" autoComplete="postal-code" aria-invalid={invalid} aria-describedby={invalid ? "area-error" : undefined} disabled={busy}/></label>
        {invalid && <CoveragePostcodeError id="area-error"/>}
        {!outcome && <button type="submit" className="primary" disabled={busy}>{busy ? "Checking your area…" : service === "cleaning" ? "See prices" : priced ? "See my estimate" : "Continue"}</button>}
      </form>
      {outcome && <CoverageNotice outcome={outcome} contact={contact} busy={busy} onRetry={() => void check()} onChangePostcode={() => input.current?.focus()}/>}
      {outcome?.kind === "unknown" && <button type="button" className="secondary" onClick={() => onDone({ suburb: suburb.trim(), postcode: normalisePostcode(postcode) })}>{service === "cleaning" ? "See prices anyway" : priced ? "See an estimate anyway" : "Continue anyway"}</button>}
      <MobileService service={service}/>
      <button type="button" className="car-link" onClick={onBack}>{service === "cleaning" ? "Back to my car" : "Back to photos"}</button>
      <p className="cam-help">We only ask for your street address when you book.</p>
    </main>
  </section>;
}
