"use client";

// Investor demo: the steps after an estimate, with sample technicians. Everything stays in this page.
// No request is sent, no money moves and nothing is saved to a real Garage.

import { useEffect, useMemo, useRef, useState } from "react";
import { DEMO_SLOTS, firstDemoDate, formatCents, formatDemoDate, sampleOffers, type DemoJob, type DemoOffer } from "@/domain/quoting/demo";
import { formatRange } from "@/domain/quoting/estimate";
import "./demo-journey.css";

export const DEMO_STEPS = ["offers", "time", "review", "booked", "check", "bill", "garage"] as const;
type DemoStep = (typeof DEMO_STEPS)[number];
export const isDemoStep = (step: string): step is DemoStep => (DEMO_STEPS as readonly string[]).includes(step);

const TIMING = [
  { id: "soon", name: "Within 24 hours", detail: "Ask for a quick turnaround, if someone is free." },
  { id: "flexible", name: "I’m flexible", detail: "The technician suggests their next free time." },
  { id: "date", name: "Choose a date and time", detail: "Pick the appointment you’d like." },
] as const;
type Timing = (typeof TIMING)[number]["id"];

const TITLES: Record<DemoStep, [string, string]> = {
  offers: ["Choose your technician", "Three sample offers for the same repair. Compare price, reviews and availability."],
  time: ["When suits you?", "All times are Adelaide time."],
  review: ["Check your booking", "In the real app, your payment is held until you’re happy with the work."],
  booked: ["Booking confirmed", "The technician has confirmed. This is a sample booking."],
  check: ["Is the repair done well?", "The technician has marked the job as finished. Your payment is released only when you agree."],
  bill: ["Repair complete", "The sample payment has been released and your bill is ready."],
  garage: ["Example Garage", "Every repair and bill stays with the car."],
};

export function DemoJourney({ job, step, go, onRestart }: { job: DemoJob; step: string; go: (step: string) => void; onRestart: () => void }) {
  const [offerId, setOfferId] = useState("");
  const [timing, setTiming] = useState<Timing | null>(null);
  const [date, setDate] = useState(() => firstDemoDate());
  const [slot, setSlot] = useState("");
  const [issue, setIssue] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const offers = useMemo(() => sampleOffers(job), [job]);
  const offer = offers.find(item => item.id === offerId);
  const shown: DemoStep = isDemoStep(step) && (offer || step === "offers") ? step : "offers";
  const [minDate] = useState(() => firstDemoDate());
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= minDate;
  const ready = timing === "date" ? validDate && !!slot : timing !== null;
  const when = timing === "date" && validDate ? `${formatDemoDate(date)}, ${slot}` : TIMING.find(item => item.id === timing)?.name ?? "";

  useEffect(() => { window.scrollTo({ top: 0 }); title.current?.focus({ preventScroll: true }); }, [shown]);

  const [heading, intro] = TITLES[shown];
  return <section className="demo-journey" role="main" aria-labelledby="demo-title">
    <div className="cam-title"><p className="demo-badge">Demo · nothing is booked or charged</p><h1 id="demo-title" ref={title} tabIndex={-1}>{heading}</h1><p>{intro}</p></div>
    <div className="demo-body">
      {shown === "offers" && <>
        {job.low_cents !== null && job.high_cents !== null && <p className="demo-line">Your estimate was <strong>{formatRange(job.low_cents, job.high_cents)}</strong></p>}
        {offers.map(item => <OfferCard key={item.id} offer={item} onChoose={() => { setOfferId(item.id); go("time"); }}/>)}
      </>}

      {shown === "time" && offer && <>
        <p className="demo-line"><strong>{offer.name}</strong><strong>{formatCents(offer.cents)}</strong></p>
        <div className="demo-options">{TIMING.map(item => <button type="button" key={item.id} aria-pressed={timing === item.id} onClick={() => setTiming(item.id)}><b>{item.name}</b><small>{item.detail}</small></button>)}</div>
        {timing === "date" && <div className="demo-date">
          <label>Date<input type="date" min={minDate} value={date} onChange={event => setDate(event.target.value)}/></label>
          {!validDate && <p role="alert">Choose tomorrow or a later date.</p>}
          <div className="demo-slots" role="group" aria-label="Time">{DEMO_SLOTS.map(value => <button type="button" key={value} aria-pressed={slot === value} onClick={() => setSlot(value)}>{value}</button>)}</div>
        </div>}
        <button type="button" className="primary" disabled={!ready} onClick={() => go("review")}>Review booking</button>
      </>}

      {offer && ["review", "booked", "check", "bill"].includes(shown) && <Summary job={job} offer={offer} when={when} label={shown === "bill" ? "Paid (sample)" : shown === "review" ? "Total" : "Payment held (sample)"}/>}
      {shown === "review" && <button type="button" className="primary" onClick={() => go("booked")}>Confirm sample booking</button>}
      {shown === "booked" && <button type="button" className="primary" onClick={() => go("check")}>See the finished job</button>}
      {shown === "check" && <>
        {issue && <p className="demo-note" role="status">The payment stays on hold while Skycar sorts it out with you and the technician. In this demo, no report is sent.</p>}
        <button type="button" className="primary" onClick={() => go("bill")}>I’m happy with the repair</button>
        <button type="button" className="secondary" onClick={() => setIssue(true)}>Report a problem</button>
      </>}
      {shown === "bill" && <>
        <p className="demo-note">Sample bill. Not a tax invoice. No payment was taken.</p>
        <button type="button" className="primary" onClick={() => go("garage")}>See it in an example Garage</button>
        <button type="button" className="secondary" onClick={() => window.print()}>Print or save the bill</button>
      </>}
      {shown === "garage" && offer && <>
        <div className="demo-card"><h2>{job.vehicle}</h2><p>Repair completed · {offer.name}</p>
          {job.lines.map(line => <p key={line.label}>{line.label}</p>)}
          <p className="demo-total"><span>Paid (sample)</span><strong>{formatCents(offer.cents)}</strong></p></div>
        <p className="demo-note">This example isn’t saved. A real Garage is private to each customer’s account.</p>
      </>}
      {(shown === "bill" || shown === "garage") && <button type="button" className="secondary" onClick={onRestart}>Start again</button>}
      {shown !== "bill" && shown !== "garage" && <button type="button" className="demo-back" onClick={() => window.history.back()}>Back</button>}
    </div>
  </section>;
}

function OfferCard({ offer, onChoose }: { offer: DemoOffer; onChoose: () => void }) {
  return <article className="demo-card" aria-label={`Sample offer from ${offer.name}`}>
    <span className="demo-sample">Sample</span>
    <div className="demo-offer-top"><span className="demo-initials" aria-hidden="true">{offer.name.split(" ").map(word => word[0]).join("")}</span><div><h2>{offer.name}</h2><small>{offer.level}</small></div><strong>{formatCents(offer.cents)}</strong></div>
    <p><b>★ {offer.rating}</b> · {offer.reviews} reviews · {offer.jobs} jobs</p>
    <p>Available: <b>{offer.available}</b></p>
    <p className="demo-reason">{offer.reason}</p>
    <details><summary>View profile</summary><p>{offer.about}</p><p>{offer.review}</p></details>
    <button type="button" className="primary" onClick={onChoose}>Choose {offer.name.split(" ")[0]}</button>
  </article>;
}

function Summary({ job, offer, when, label }: { job: DemoJob; offer: DemoOffer; when: string; label: string }) {
  return <div className="demo-card">
    <h2>{offer.name}</h2><p>{when}</p><p>{job.vehicle}</p>
    {job.lines.map(line => <p key={line.label} className="demo-row"><span><b>{line.label}</b><small>{line.detail}</small></span></p>)}
    <p className="demo-total"><span>{label}</span><strong>{formatCents(offer.cents)}</strong></p>
  </div>;
}
