"use client";

// Cleaning and detailing prices before any contact details (D-027): where the car is, then every package with what is
// included and what technicians nearby charge for this size of car.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { CAR_SIZES, CLEANING_PACKAGES, carSize, cleaningPackage, durationText, readCustomerOffers } from "@/domain/care/cleaning.mjs";
import { isPostcodeShape, normalisePostcode } from "@/domain/care/coverage";
import { CLEANING_REQUESTS, type CleaningChoice } from "@/domain/care/service-choices";
import { date } from "@/domain/care/when.mjs";
import type { SupportContact } from "@/domain/care/support-contact";
import { QUOTE_HANDOFF_KEY } from "@/domain/quoting/estimate";
import { CleanOften } from "./clean-often";
import { CleaningIncludes } from "./cleaning-includes";
import { QuoteArea, type Place } from "./quote-area";
import "./quote-screen.css";
import "./car-scan.css";
import "./cleaning-menu.css";
import { SkycarLogo } from "@/components/skycar-logo";

type Offer = { expert_id: string; name: string; package: string; total_cents: number; minutes: number; next_start: string; rating_average: number | null; rating_count: number };
const dollars = (cents: number) => new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" }).format(cents / 100);
function handoff(): Record<string, unknown> {
  try { return JSON.parse(sessionStorage.getItem(QUOTE_HANDOFF_KEY) ?? "null") ?? {}; } catch { return {}; }
}

const GROUPS = { cleaning: "Regular cleans", detailing: "Detailing", sale: "Selling your car?" };
const groupOf = (item: { id: string; group: string }) => (item.id === "pre_sale" ? "sale" : item.group) as keyof typeof GROUPS;

/** `plans`: cleans can repeat. `weeks` and `wanted` were chosen before the car scan (/care/plans). */
export function CleaningMenu({ choice, plans = false, weeks: chosenWeeks = null, wanted, supportContact }: { choice: CleaningChoice; plans?: boolean; weeks?: number | null; wanted?: string; supportContact: SupportContact | null }) {
  const router = useRouter();
  const [place, setPlace] = useState<Place | null>(null);
  const [asking, setAsking] = useState(true);
  const [size, setSize] = useState("medium");
  const [weeks, setWeeks] = useState(chosenWeeks);
  const [loaded, setLoaded] = useState<{ for: string; offers: Offer[] | null } | null>(null);
  const [tries, setTries] = useState(0);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const kept = handoff();
    /* eslint-disable react-hooks/set-state-in-effect -- sessionStorage can only be read after the page has loaded */
    if (typeof kept.size === "string" && carSize(kept.size)) setSize(kept.size);
    if (typeof kept.suburb === "string" && isPostcodeShape(normalisePostcode(kept.postcode))) setPlace({ suburb: kept.suburb, postcode: normalisePostcode(kept.postcode) });
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  const query = place && !asking ? `${place.postcode}:${size}:${tries}` : "";
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController(), [postcode, chosen] = query.split(":");
    fetch(`/api/v1/care/cleaning-prices?postcode=${postcode}&size=${chosen}`, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) })
      .then(async response => { if (!response.ok) throw new Error(); setLoaded({ for: query, offers: readCustomerOffers((await response.json()).data.offers) as Offer[] }); })
      .catch(() => { if (!controller.signal.aborted) setLoaded({ for: query, offers: null }); });
    return () => controller.abort();
  }, [query]);
  useEffect(() => { if (!asking) heading.current?.focus(); }, [asking]);

  const current = loaded?.for === query ? loaded : null;
  // What they came for first: the package chosen before the scan, then its kind.
  const first = wanted ? groupOf(cleaningPackage(wanted)!) : choice;
  const order = [...(["cleaning", "detailing", "sale"] as const)].sort((a, b) => Number(b === first) - Number(a === first));
  const inGroup = (group: string) => CLEANING_PACKAGES.filter(item => groupOf(item) === group).sort((a, b) => Number(b.id === wanted) - Number(a.id === wanted));

  function choose(id: string) {
    const item = CLEANING_PACKAGES.find(entry => entry.id === id)!, extra = note.trim();
    try {
      sessionStorage.setItem(QUOTE_HANDOFF_KEY, JSON.stringify({ ...handoff(), description: `${item.name}.${extra ? ` ${extra}` : ""}`, size, ...place, cleaning: { package: id, size, ...(weeks && item.regular ? { every_weeks: weeks } : {}) }, priced: !!current?.offers?.some(offer => offer.package === id) }));
      router.push("/care/request?service=cleaning&from=scan");
    } catch { setError("Your browser is blocking storage, so we can’t carry your choice over. Allow it for this site and try again."); }
  }

  return <div className="quote-screen"><article>
    <header><SkycarLogo/><span>{choice === "detailing" ? "Detailing" : "Car cleaning"}</span></header>
    {asking || !place
      ? <QuoteArea key={place?.postcode ?? ""} place={place} contact={supportContact} service="cleaning" onBack={() => router.push(`/care/scan?for=${choice}${wanted ? `&package=${wanted}` : ""}${weeks ? `&every=${weeks}` : ""}`)} onDone={next => { setPlace(next); setAsking(false); }}/>
      : <section className="car-scan" aria-labelledby="menu-title">
        <div className="cam-title"><h1 id="menu-title" ref={heading} tabIndex={-1}>Choose your clean</h1><p>One total price, fees and GST included. We come to you in {place.suburb || place.postcode}.</p></div>
        <main>
          <button type="button" className="car-link" onClick={() => setAsking(true)}>Change area</button>
          <fieldset className="menu-sizes"><legend>Your car’s size</legend>{CAR_SIZES.map(item => <label key={item.id}><input type="radio" name="size" value={item.id} checked={size === item.id} onChange={() => setSize(item.id)}/><strong>{item.name}</strong><span>{item.detail}</span></label>)}</fieldset>
          {!current && <p role="status">Finding prices near you…</p>}
          {current && !current.offers && <p className="car-note" role="alert">We couldn’t load the prices. <button type="button" className="car-link" onClick={() => setTries(tries + 1)}>Try again</button></p>}
          {plans && first === "cleaning" && <CleanOften weeks={weeks} onChange={setWeeks}/>}
          {order.map(group => <Fragment key={group}><h2 className="menu-group">{GROUPS[group]}</h2>
          {plans && group === "cleaning" && first !== "cleaning" && <CleanOften weeks={weeks} onChange={setWeeks}/>}
          {inGroup(group).map(item => {
            const offers = current?.offers?.filter(offer => offer.package === item.id) ?? [], repeats = !!weeks && !!item.regular;
            return <section className="menu-package clean-card" key={item.id} aria-labelledby={`menu-${item.id}`}>
              <div className="clean-head"><div><h3 id={`menu-${item.id}`}>{item.name}</h3><p>{item.detail}</p></div>
                {offers.length > 0 ? <p className="clean-price">{offers.length > 1 && <span>from</span>}<strong>{dollars(offers[0].total_cents)}</strong>{repeats && <span>each clean</span>}</p> : <span className="clean-time">About {durationText(item.minutes)}</span>}</div>
              <CleaningIncludes item={item} folded={group !== first || item.includes.length > 9}/>
              {offers.length > 0 && <details><summary>{offers.length === 1 ? "1 technician" : `${offers.length} technicians`} near you</summary><ul className="menu-offers">{offers.map(offer => <li key={offer.expert_id}><div><strong>{offer.name}</strong><span>{offer.rating_count ? `★ ${offer.rating_average} (${offer.rating_count})` : "New on Skycar"} · {durationText(offer.minutes)}</span><span>Next free {date(offer.next_start)}</span></div><b>{dollars(offer.total_cents)}</b></li>)}</ul></details>}
              {current && <button type="button" className={offers.length ? "clean-button" : "clean-button quiet"} onClick={() => choose(item.id)} aria-label={`${offers.length ? "Choose" : "Ask for a quote:"} ${item.name}${offers.length && repeats ? `, every ${weeks} weeks` : ""}`}>{offers.length ? repeats ? `Choose, every ${weeks} weeks` : "Choose" : "Ask for a quote"}</button>}
            </section>;
          })}</Fragment>)}
          <label className="menu-note">Anything we should know? <span>Optional</span><textarea value={note} onChange={event => setNote(event.target.value)} maxLength={500} rows={2} placeholder="For example: pet hair on the back seat"/></label>
          {error && <p className="car-note" role="alert">{error}</p>}
          <p className="cam-help">Next, tell us how to reach you. Then you pick your technician and time. Something else in mind? <Link href="/care/request?service=cleaning&from=scan" onClick={() => { try { sessionStorage.setItem(QUOTE_HANDOFF_KEY, JSON.stringify({ ...handoff(), ...place, description: note.trim() || CLEANING_REQUESTS[choice], cleaning: undefined, priced: undefined })); } catch { /* the form starts empty */ } }}>Describe it instead</Link></p>
        </main>
      </section>}
  </article></div>;
}
